// The planets whose surface was mapped, for the points pass: their maps on the GPU, and what shaders/mapped.wgsl needs to light
// one of them at a moment. A map is loaded when its planet is first seen as more than a point. Until then, and for a planet of
// which there is no map, the disc is even (shaders/surface.wgsl).
import { PLANETS, type PlanetName } from '../astro/bodies.ts';
import { spotLongitude } from '../astro/redSpot.ts';
import type { ObservedPlanet, Sky } from '../astro/sky.ts';
import { dot, type Mat3 } from '../astro/vec.ts';
import { readAsset } from '../network.ts';
import { PLANET_MAPS, SATURN_RINGS } from '../physics/planetMapData.ts';
import {
  litInto,
  mapGainInto,
  RING_FLOATS,
  RING_TEXELS,
  ringSumsInto,
  ringTableInto,
  type Lit,
  type Pattern,
  type RingProfile,
} from '../physics/planetSurface.ts';
import { root } from '../roots.ts';
import { decode } from './decode.ts';
import { bindGroup, StructWriter, uniformBuffer, writeLevelsInParts } from './gpu.ts';
import type { Pipelines } from './pipelines.ts';
import type { CubeLevel } from './planetMap.ts';
import type { LightingState, ViewState } from './state.ts';
import type { Pace } from './turns.ts';

/** Mapped in shaders/mapped.wgsl, bytes. */
const MAPPED_BYTES = 144;
/** The radius of a disc, or the width of its lit part, in pixels, from which its map is drawn: SHOWS_FROM in the shader. */
const SHOWS_FROM = 2;
/** A planet is seen as far from its middle, in radii: WIDEST in points.wgsl. */
export const WIDEST = 2.3;
/** How long the integral over a disc and the light of the rings stand, ms of the sky's time. */
const TURNS_LITTLE = 60_000,
  TILTS_LITTLE = 3_600_000;

export interface PlanetAsset {
  texture: GPUTexture;
  pattern: Pattern;
  rings?: RingProfile;
}

export async function loadPlanetMap(
  device: GPUDevice,
  name: PlanetName,
  signal: AbortSignal,
  pace?: Pace,
): Promise<PlanetAsset> {
  const map = PLANET_MAPS[name]!;
  const [bytes, ringBytes] = await Promise.all([
    readAsset(root(map.file), signal, 5),
    name === 'saturn' ? readAsset(root(SATURN_RINGS.file), signal, 5) : undefined,
  ]);
  const image = new Blob([bytes], { type: 'image/avif' }),
    { face, stretch, scotopic } = map;
  const { levels, pattern } = await decode<{ levels: CubeLevel[]; pattern: Pattern }>(
    { kind: 'planet', image, shape: { face, stretch, scotopic } },
    signal,
  );
  signal.throwIfAborted();
  const texture = device.createTexture({
    label: 'map of ' + name,
    size: [face, face, 6],
    format: 'rgba8unorm-srgb',
    mipLevelCount: levels.length / 6,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  try {
    for (let layer = 0; layer < 6; layer++)
      await writeLevelsInParts(
        device,
        texture,
        levels.filter((l) => l.layer === layer),
        4,
        signal,
        pace,
        layer,
      );
  } catch (error) {
    texture.destroy();
    throw error;
  }
  return { texture, pattern, rings: ringBytes && readRings(ringBytes) };
}

/** The rings as tools/build-planet-maps.mts writes them: 16-bit numbers, the depths and then the albedo in four channels. */
export function readRings(bytes: ArrayBuffer): RingProfile {
  const { inner, outer, depths, depthUnit, albedoUnit } = SATURN_RINGS,
    view = new DataView(bytes),
    all = view.byteLength / 2;
  const numbers = (from: number, to: number, unit: number) =>
    Float32Array.from({ length: to - from }, (_, i) => view.getUint16(2 * (from + i), true) * unit);
  return { inner, outer, depth: numbers(0, depths, depthUnit), albedo: numbers(depths, all, albedoUnit) };
}

interface Rings {
  readonly profile: RingProfile;
  readonly table: Float32Array;
  readonly albedo: readonly [number, number, number, number];
  readonly sums: GPUTexture;
  at: number;
}
interface Resident {
  readonly uniform: GPUBuffer;
  readonly group: GPUBindGroup;
  readonly asset: PlanetAsset;
  readonly rings?: Rings;
  readonly lit: Lit;
  readonly toMap: Mat3;
  readonly gain: Float64Array;
  /** The moment of `gain`, and the version of the lighting that the uniform holds. */
  at: number;
  version: number;
  shown: boolean;
}

/** Whether a disc is large enough for its map to show, and the planet is in the view. */
export function mapShows(p: ObservedPlanet, view: ViewState) {
  const radius = p.angularRadius / view.pixelAngle;
  return (
    radius * Math.min(1, 1 + Math.cos(p.phaseAngle)) > SHOWS_FROM &&
    dot(p.direction, view.forward) > Math.cos(Math.min(Math.PI, view.corner + WIDEST * p.angularRadius + BENDING))
  );
}
/** The most that the air moves a planet in the view, radians. */
const BENDING = 0.012;

export class PlanetMaps {
  private readonly held: (Resident | undefined)[] = PLANETS.map(() => undefined);
  private readonly writer = new StructWriter(MAPPED_BYTES);
  private readonly sums = new Float32Array(2 * 4 * (RING_TEXELS + 1));
  private readonly turned: Mat3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  private programs?: ReturnType<Pipelines['createMapped']>;
  private made?: Awaited<ReturnType<Pipelines['createMapped']>>;
  private none?: GPUTextureView;
  private bent?: GPUSampler;

  constructor(
    private readonly device: GPUDevice,
    private readonly p: Pipelines,
  ) {}

  /** The programs, which nobody needs before the first map. */
  async compile() {
    this.made = await (this.programs ??= this.p.createMapped());
  }

  /** Takes a map, once the programs are there. */
  set(name: PlanetName, asset: PlanetAsset) {
    const { device, made } = this,
      index = PLANETS.findIndex((p) => p.name === name);
    if (!made) throw new Error('compile first');
    const rings: Rings | undefined = asset.rings && {
      profile: asset.rings,
      table: new Float32Array(RING_TEXELS * RING_FLOATS),
      albedo: SATURN_RINGS.globe,
      sums: device.createTexture({
        label: 'sums over the rings',
        size: [RING_TEXELS + 1, 2],
        format: 'rgba32float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      }),
      at: NaN,
    };
    this.none ??= device
      .createTexture({ label: 'no rings', size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING })
      .createView();
    this.bent ??= device.createSampler({
      label: 'map of a planet',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      maxAnisotropy: 8,
    });
    const uniform = uniformBuffer(device, 'mapped planet', MAPPED_BYTES);
    this.held[index]?.asset.texture.destroy();
    this.held[index] = {
      uniform,
      asset,
      rings,
      group: bindGroup(device, 'mapped planet', made.layout, [
        uniform,
        asset.texture.createView({ dimension: 'cube' }),
        this.bent,
        rings?.sums.createView() ?? this.none,
      ]),
      lit: { eye: [0, 0, 0], sun: [0, 0, 0], flat: PLANETS[index]!.radius[1] / PLANETS[index]!.radius[0] },
      toMap: [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
      gain: new Float64Array(8),
      at: NaN,
      version: -1,
      shown: false,
    };
  }

  /** Lights what is in the view. Tells whether any map shows. */
  update(sky: Sky, l: LightingState, view: ViewState, wanted: boolean) {
    let any = false;
    for (let i = 0; i < this.held.length; i++) {
      const own = this.held[i];
      if (!own) continue;
      own.shown = wanted && mapShows(sky.planets[i]!, view);
      if (!own.shown) continue;
      any = true;
      if (own.version !== l.version) this.light(own, sky.planets[i]!, sky);
      own.version = l.version;
    }
    return any;
  }
  shows(i: number) {
    return this.held[i]?.shown === true;
  }

  draw(pass: GPURenderPassEncoder, i: number) {
    const own = this.held[i]!,
      { globe, ringed } = this.made!;
    pass.setPipeline(own.rings ? ringed : globe);
    pass.setBindGroup(2, own.group);
    pass.draw(6, 1, 0, i);
  }

  private light(own: Resident, p: ObservedPlanet, sky: Sky) {
    const map = PLANET_MAPS[p.name]!,
      { lit, toMap, gain, asset, rings } = own,
      { utcMs, tdbSec } = sky.instant;
    turnedInto(toMap, p.enuToBody, p.name === 'jupiter' ? spotLongitude(tdbSec / 86400) - map.spot! : 0);
    litInto(lit, toMap, p.direction, p.toSun);
    let fresh = false;
    if (rings && !(Math.abs(utcMs - rings.at) < TILTS_LITTLE)) {
      rings.at = utcMs;
      fresh = true;
      ringTableInto(rings.table, rings.profile, lit.sun[2], -lit.eye[2], (p.phaseAngle * 180) / Math.PI);
      ringSumsInto(this.sums, rings.table, rings.profile);
      this.device.queue.writeTexture({ texture: rings.sums }, this.sums, { bytesPerRow: 16 * (RING_TEXELS + 1) }, [
        RING_TEXELS + 1,
        2,
      ]);
    }
    if (fresh || !(Math.abs(utcMs - own.at) < TURNS_LITTLE)) {
      own.at = utcMs;
      mapGainInto(gain, lit, map.law, asset.pattern, rings);
    }
    const [x, y, z, v] = map.law,
      w = this.writer.reset().mat3(toMap).vec3(lit.sun).float(lit.flat);
    w.vec4(2 * y - 2, 2 * (x - y), 2 * (z - y), 2 * (v - y));
    w.vec4(gain[0]!, gain[1]!, gain[2]!, gain[3]!).vec4(gain[4]!, gain[5]!, gain[6]!, gain[7]!);
    w.vec3(map.scotopic)
      .float(rings?.profile.inner ?? 0)
      .float(rings?.profile.outer ?? 1)
      .float(Math.PI / 2 / map.face);
    this.device.queue.writeBuffer(own.uniform, 0, w.end());
  }
}

/** The axes of a body turned about its pole, so that the longitudes on it grow by `angle` to the east. */
function turnedInto(out: Mat3, m: Mat3, angle: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  for (let i = 0; i < 3; i++) {
    out[0][i] = c * m[0][i]! - s * m[1][i]!;
    out[1][i] = s * m[0][i]! + c * m[1][i]!;
    out[2][i] = m[2][i]!;
  }
}
