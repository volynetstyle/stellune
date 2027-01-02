// Cached HDR scene and lunar mask. Remember the light actually drawn so subpixel motion accumulates.
import type { EmissionField, SkyScene } from '../astro/scene.ts';
import { angle, copyInto, identity, mulTransposeInto, type Mat3, type Vec3 } from '../astro/vec.ts';
import type { AlbedoMap } from '../physics/moon.ts';
import { CIE_Y } from '../physics/spectralData.ts';
import { readAsset } from '../network.ts';
import { root } from '../roots.ts';
import { LEVEL_LIGHT, type MipLevel } from './milkyWayMap.ts';
import { Undrawn } from './starlight.ts';
import { decode } from './decode.ts';
import type { MoonLevel } from './moonMap.ts';
import { bindGroup, StructWriter, uniformBuffer, writeLevelsInParts } from './gpu.ts';
import type { Landscape } from './landscape.ts';
import type { Atmosphere } from './atmosphere.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import { writeSource } from './sky.ts';
import { capBounds, joinBounds } from './projection.ts';
import {
  DIRTY,
  milkyWayVisible,
  MOON_SHADOW_FLOATS,
  writeView,
  type DrawnDisc,
  type FrameState,
  type Options,
  type Source,
} from './state.ts';
import type { GpuTimer } from './timer.ts';
import type { Pace } from './turns.ts';
import { lunarFacingTable, SURFACE_FACING, SURFACE_LATITUDES, SURFACE_LONGITUDES } from '../physics/lunarSurface.ts';

/** The law's table in vec4 (scene.wgsl MoonTables): its nodes fill them exactly. */
const SURFACE_FLOATS = SURFACE_LONGITUDES * SURFACE_LATITUDES;

const FLAG_TERRAIN = 1,
  FLAG_MILKY_WAY = 2,
  FLAG_REFRACTION = 4,
  FLAG_ECLIPSE = 8,
  FLAG_GEOMETRY = 16;

/** The table of light from beyond the air: elevations × (zodiacal light, black bodies, fields), as in scene.wgsl. */
const TRANSFER_WIDTH = 4096,
  TEMPERATURES = 48;

// Field and Screen in scene.wgsl each have two 16-byte rows of geometry and one S16 spectrum.
// A field also has the luminance of its spectrum outside the air, the unit of its row in the transfer table.
// Grids and radial profiles share a flat array of scalar samples. Counts in Frame allow empty lists.
function uploadFields(device: GPUDevice, { fields, screens }: SkyScene) {
  const stride = 96;
  const grids = new StructWriter(stride * fields.length),
    masks = new StructWriter(stride * screens.length);
  const samples = new Float32Array(
    fields.reduce((n, f) => n + f.samples.length, 0) + screens.reduce((n, s) => n + s.profile.length, 0),
  );
  let offset = 0;
  for (const f of fields) {
    if (!Number.isInteger(f.side) || f.side < 1 || f.samples.length !== f.side ** 2 || !(f.step > 0))
      throw new RangeError('Invalid emission grid');
    grids
      .vec2(Math.cos(f.longitude), Math.sin(f.longitude))
      .float(f.z)
      .float(f.step)
      .uint(f.side)
      .uint(offset)
      .float(683 * f.spectrum.reduce((sum, v, b) => sum + v * CIE_Y[b]!, 0))
      .s16(f.spectrum);
    samples.set(f.samples, offset);
    offset += f.samples.length;
  }
  for (const s of screens) {
    if (s.profile.length < 2 || !(s.radius > 0)) throw new RangeError('Invalid extinction profile');
    masks.vec3(s.centre).float(s.radius).uint(s.profile.length).uint(offset).s16(s.spectrum);
    samples.set(s.profile, offset);
    offset += s.profile.length;
  }
  function upload(label: string, data: ArrayBuffer, minimum: number) {
    const buffer = device.createBuffer({
      label,
      size: Math.max(minimum, data.byteLength),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    if (data.byteLength) device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }
  return {
    fieldCount: fields.length,
    screenCount: screens.length,
    fields: upload('fields', grids.end(), stride),
    screens: upload('screens', masks.end(), stride),
    samples: upload('samples', samples.buffer, 4),
  };
}

/** A cone around everything a source covers: its axis in Galactic coordinates and its angular radius. */
interface Cone {
  readonly axis: Vec3;
  readonly radius: number;
}
function fieldCone({ longitude, z, step, side }: EmissionField): Cone {
  const c = Math.sqrt(1 - z * z);
  // Half the diagonal of the grid with the border of its reconstruction; longitude and sin(latitude) stretch by 1 / c.
  return {
    axis: [c * Math.cos(longitude), c * Math.sin(longitude), z],
    radius: ((side + 1) * step * Math.SQRT1_2) / c,
  };
}

/** What airBefore of scene.wgsl adds the height of a pixel to, as sines: for the middle of the disc it gives that of the body. */
function airBefore(disc: DrawnDisc, { angularRadius }: Source, apparent: Vec3) {
  const share = angularRadius / disc.angularRadius;
  return disc.lift ? (apparent[2] - share * disc.apparent[2]) / (1 - share) : apparent[2];
}

export class Scene {
  readonly diffuse: ReturnType<typeof uploadFields>;
  private readonly mipSampler: GPUSampler;
  private readonly landscapeSampler: GPUSampler;
  private readonly writer = new StructWriter(800);
  private readonly transfer: GPUTexture;
  private readonly transferGroup: GPUBindGroup;
  private readonly fieldCones: readonly Cone[];
  private readonly screenCones: readonly Cone[];
  private readonly axis: Vec3 = [0, 0, 1];
  private readonly apparent: Vec3 = [0, 0, 1];
  /** Where the next drawing needs fields, screens and discs (scene.wgsl DETAIL, DISCS): x, y, width, height of each. */
  private readonly bounds: Int32Array;
  private rectangles = 0;
  /** They would cover as many pixels as the target has: all of it is drawn in detail, once. */
  private whole = false;
  private moonInView = false;
  /** Whether the next drawing has the Sun's disc or the Moon's, and so needs the lunar target. */
  discInView = false;
  /** Checks: every source taken to reach every pixel, or none any. */
  declare probe?: 'all' | 'none';
  /** The place the table was made for. */
  private transferPlace = 0;
  private milkyWay: Starlight;
  /** The share of the survey's levels that is not drawn as points. */
  private readonly undrawn = new Undrawn();
  private moonAlbedo: GPUTexture;
  readonly uniform: GPUBuffer;
  /**
   * What the lunar disc reads besides its map (scene.wgsl MoonTables): the Earth's shadow (LightingState.moonShadow),
   * written only while there is one, and the surface's law at the phase, written with the photometry.
   */
  private readonly moonTables: GPUBuffer;
  /** The photometry whose law it holds. */
  private surfaceOf?: object;
  /** What it holds: the geometry of a lighting version, the table of an instant and photometry. */
  private readonly eclipseWritten: { lighting: number; tableMs: number; of?: object } = { lighting: -1, tableMs: NaN };
  /** What the cached scene shows; it is rendered again when any of it changes. */
  private readonly shown = {
    valid: false,
    lunar: false,
    cssHeight: 0,
    flags: 0,
    milkyWayScale: 0,
    skyVersion: 0,
    /** The lighting version the scene was drawn with, and copies of what it was drawn for. */
    lightingVersion: -1,
    sun: [0, 0, 1] as Vec3,
    moon: [0, 0, 1] as Vec3,
    galactic: identity(),
  };

  constructor(
    private readonly device: GPUDevice,
    private readonly p: Pipelines,
    sources: SkyScene,
  ) {
    this.uniform = uniformBuffer(device, 'frame', this.writer.bytes);
    this.moonTables = device.createBuffer({
      label: 'moon tables',
      size: 4 * (MOON_SHADOW_FLOATS + SURFACE_FLOATS + 4 * Math.ceil(SURFACE_FACING / 4)),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    });
    device.queue.writeBuffer(this.moonTables, 4 * (MOON_SHADOW_FLOATS + SURFACE_FLOATS), lunarFacingTable);
    this.diffuse = uploadFields(device, sources);
    this.fieldCones = sources.fields.map(fieldCone);
    this.screenCones = sources.screens.map(({ centre, radius }) => ({ axis: centre, radius }));
    this.bounds = new Int32Array(4 * (2 + sources.fields.length + sources.screens.length));
    const rows = 1 + TEMPERATURES + this.diffuse.fieldCount;
    this.transfer = device.createTexture({
      label: 'sky transfer',
      size: [TRANSFER_WIDTH, 2 ** Math.ceil(Math.log2(rows))],
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    });
    this.transferGroup = bindGroup(device, 'sky transfer', p.transferLayout, [
      [0, this.uniform],
      [11, this.diffuse.fields],
      [15, this.transfer.createView()],
    ]);
    const none = (label: string, format: GPUTextureFormat) =>
      device.createTexture({ label, size: [1, 1], format, usage: GPUTextureUsage.TEXTURE_BINDING });
    this.milkyWay = {
      faint: none('empty Milky Way', 'rg16float'),
      levels: none('no light of the levels', 'rgba16float'),
    };
    this.moonAlbedo = device.createTexture({
      label: 'uniform lunar albedo',
      size: [1, 1],
      format: 'r16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({ texture: this.moonAlbedo }, new Uint16Array([0x3c00]), {}, [1, 1]);
    this.mipSampler = device.createSampler({
      label: 'mip',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      addressModeU: 'repeat',
      maxAnisotropy: 1,
    });
    this.landscapeSampler = device.createSampler({
      label: 'landscape',
      magFilter: 'linear',
      minFilter: 'linear',
      mipmapFilter: 'linear',
      addressModeU: 'repeat',
      maxAnisotropy: 8,
    });
  }

  replaceMilkyWay(light: Starlight) {
    const old = this.milkyWay;
    this.milkyWay = light;
    return old;
  }

  replaceMoonAlbedo(texture: GPUTexture) {
    const old = this.moonAlbedo;
    this.moonAlbedo = texture;
    return old;
  }

  bind(sky: GPUTextureView, atmosphere: Atmosphere, adaptation: GPUBuffer, landscape: Landscape) {
    return bindGroup(this.device, 'scene', this.p.sceneLayout, [
      this.uniform,
      sky,
      this.milkyWay.faint.createView(),
      this.moonAlbedo.createView(),
      atmosphere.refractionTexture.createView(),
      adaptation,
      this.mipSampler,
      atmosphere.zodiacal.createView(),
      landscape.texture.createView(),
      this.landscapeSampler,
      landscape.horizon,
      this.diffuse.fields,
      this.diffuse.screens,
      this.diffuse.samples,
      this.transfer.createView(),
      [16, atmosphere.refractionMapTexture.createView()],
      [17, this.moonTables],
      [18, this.milkyWay.levels.createView()],
    ]);
  }

  /** `drawn`: the share of the stars of each level that is drawn, `faint`: the light of the archive's (StarTiles). */
  changes(
    frame: FrameState,
    options: Options,
    cssHeight: number,
    viewChanged: boolean,
    skyVersion: number,
    drawn: ArrayLike<number>,
    faint: ArrayLike<number>,
  ) {
    const { view: v, lighting: inputs } = frame;
    let dirty = 0;
    const flags = (frame.flags =
      (options.terrain ? FLAG_TERRAIN : 0) |
      (milkyWayVisible(frame, options) ? FLAG_MILKY_WAY : 0) |
      (options.refraction ? FLAG_REFRACTION : 0) |
      (inputs.moonShadowActive ? FLAG_ECLIPSE : 0) |
      (import.meta.env.DEV && options.geometry ? FLAG_GEOMETRY : 0));
    if (import.meta.env.DEV) frame.flags |= options.emissionProbe === 'B' ? 32 : options.emissionProbe === 'D' ? 64 : 0;
    const s = this.shown,
      galactic = inputs.enuToGalactic,
      tolerance = 0.25 * v.pixelAngle;
    const lightingMoved = s.lightingVersion !== inputs.version;
    // The light on the scene: a new sky map, refraction or terrain switched.
    if (s.skyVersion !== skyVersion || ((s.flags ^ flags) & (FLAG_REFRACTION | FLAG_TERRAIN)) !== 0)
      dirty |= DIRTY.LIGHTING;
    const others = (flags & FLAG_MILKY_WAY) !== 0 && this.undrawn.update(drawn, faint, options);
    // The cached scene: a new view, target or setting, other stars drawn, or sources moved by a quarter pixel.
    if (
      others ||
      !s.valid ||
      viewChanged ||
      s.cssHeight !== cssHeight ||
      s.flags !== frame.flags ||
      s.milkyWayScale !== options.milkyWayScale ||
      (lightingMoved &&
        (angle(s.sun, frame.sunDrawn.direction) > tolerance ||
          angle(s.moon, frame.moonDrawn.direction) > tolerance ||
          angle(s.galactic[0], galactic[0]) > tolerance ||
          angle(s.galactic[1], galactic[1]) > tolerance ||
          angle(s.galactic[2], galactic[2]) > tolerance))
    )
      dirty |= DIRTY.SCENE;
    return dirty;
  }

  /** A frame was lost, and perhaps the table of the place with it. */
  forget() {
    this.transferPlace = 0;
  }

  // Adaptation reads the direct sources between scene updates, too.
  write(frame: FrameState, options: Options, atmosphere: Atmosphere, L: Landscape, time: number) {
    const { lighting: inputs, view, flags, horizonSin, sunDrawn, moonDrawn } = frame;
    const lit = options.terrain ? 1 : 0;
    // The pixels each source may reach, by its apparent place. The margin holds a pixel's width, the aberration of the
    // survey fields and the bands' own refraction; for a source under the horizon, whose limb may be above, all of it.
    const lowest = Math.max(atmosphere.state.groundSin, horizonSin - 0.02);
    const bend = options.refraction ? atmosphere.state.maxBending : 0;
    this.rectangles = 0;
    const galactic = inputs.enuToGalactic,
      air = options.refraction;
    const fields = this.coneInView(this.fieldCones, galactic, atmosphere, air, view, lowest, bend);
    const screens =
      (flags & FLAG_MILKY_WAY) !== 0 &&
      this.coneInView(this.screenCones, galactic, atmosphere, air, view, lowest, bend);
    const fieldCount = fields ? this.diffuse.fieldCount : 0,
      screenCount = screens ? this.diffuse.screenCount : 0;
    const sun = this.capInView(sunDrawn.direction, sunDrawn.angularRadius, atmosphere, air, view, lowest, bend);
    this.moonInView = this.capInView(moonDrawn.direction, moonDrawn.angularRadius, atmosphere, air, view, lowest, bend);
    this.discInView = sun || this.moonInView;
    this.rectangles = joinBounds(this.bounds, this.rectangles);
    this.whole =
      (import.meta.env.DEV && (flags & FLAG_GEOMETRY) !== 0) || this.detailPixels >= view.width * view.height;
    const f = writeView(this.writer.reset(), view).float(time);
    writeSource(f, inputs.sun);
    writeSource(f, inputs.moon);
    f.s16(inputs.sunLimbMean)
      .s16(inputs.moonPhotometry!.kSun)
      .s16(inputs.moonPhotometry!.kEarth)
      .s16(inputs.earthshine);
    f.s16(inputs.zodiacal);
    f.mat3(inputs.enuToGalactic).mat3(inputs.enuToEcliptic).mat3(inputs.enuToMoon);
    f.float(inputs.sunEclipticLongitude).uint(flags).uint(fieldCount).uint(screenCount);
    f.vec4(L.top, L.north, L.bins, lit)
      .vec4(horizonSin, airBefore(moonDrawn, inputs.moon, frame.moonApparent), options.milkyWayScale, lowest)
      .vec3(inputs.moonToSun)
      .float(moonDrawn.angularRadius)
      .vec3(inputs.galacticBeta)
      .float(moonDrawn.lift);
    const { share, faint } = this.undrawn;
    f.vec4(share[0]!, share[1]!, share[2]!, share[3]!);
    f.vec4(faint, sunDrawn.angularRadius, sunDrawn.lift, airBefore(sunDrawn, inputs.sun, frame.sunApparent));
    this.device.queue.writeBuffer(this.uniform, 0, f.end());
    // The shadow moves across the Moon at a thirtieth of the Moon's own motion in the sky, so the quarter pixel by
    // which the Moon has to move before the scene is drawn again holds it too.
    const photometry = inputs.moonPhotometry!;
    if (this.surfaceOf !== photometry) {
      this.device.queue.writeBuffer(this.moonTables, 4 * MOON_SHADOW_FLOATS, photometry.surface);
      this.surfaceOf = photometry;
    }
    const e = this.eclipseWritten;
    if ((flags & FLAG_ECLIPSE) !== 0 && e.lighting !== inputs.version) {
      const whole = e.tableMs !== inputs.moonShadowMs || e.of !== inputs.moonShadowOf;
      this.device.queue.writeBuffer(this.moonTables, 0, inputs.moonShadow, 0, whole ? MOON_SHADOW_FLOATS : 16);
      e.lighting = inputs.version;
      e.tableMs = inputs.moonShadowMs;
      e.of = inputs.moonShadowOf;
    }
  }

  /** Adds the rectangle of a source to `bounds`; false when no pixel may see it. */
  private capInView(
    direction: Vec3,
    radius: number,
    atmosphere: Atmosphere,
    refraction: boolean,
    view: FrameState['view'],
    lowest: number,
    bend: number,
  ) {
    if (import.meta.env.DEV && this.probe === 'none') return false;
    const seen = atmosphere.apparentInto(direction, refraction, this.apparent);
    const bent = seen[2] !== direction[2] || !bend;
    const reach = 1.1 * radius + (bent ? 0.05 : 1.1) * bend + view.pixelAngle + 0.0005;
    const at = 4 * this.rectangles;
    if (import.meta.env.DEV && this.probe === 'all') this.bounds.set([0, 0, view.width, view.height], at);
    else if (seen[2] + reach < lowest || !capBounds(this.bounds, at, view, seen, reach)) return false;
    this.rectangles++;
    return true;
  }
  /** The rectangles of all the cones that reach a pixel; whether any does. */
  private coneInView(
    cones: readonly Cone[],
    galactic: Mat3,
    atmosphere: Atmosphere,
    refraction: boolean,
    view: FrameState['view'],
    lowest: number,
    bend: number,
  ) {
    let any = false;
    for (let i = 0; i < cones.length; i++) {
      const { axis, radius } = cones[i]!;
      if (
        this.capInView(mulTransposeInto(this.axis, galactic, axis), radius, atmosphere, refraction, view, lowest, bend)
      )
        any = true;
    }
    return any;
  }

  get lunar() {
    return this.shown.lunar;
  }
  /** Pixels in the rectangles, overlaps counted twice. */
  get detailPixels() {
    let pixels = 0;
    for (let i = 0; i < 4 * this.rectangles; i += 4) pixels += this.bounds[i + 2]! * this.bounds[i + 3]!;
    return pixels;
  }

  draw(
    encoder: GPUCommandEncoder,
    descriptor: GPURenderPassDescriptor,
    group: GPUBindGroup,
    atmosphere: Atmosphere,
    frame: FrameState,
    options: Options,
    skyVersion: number,
    cssHeight: number,
    timer?: GpuTimer,
  ) {
    const { lighting: inputs, flags } = frame;
    const s = this.shown,
      galactic = inputs.enuToGalactic;
    if (this.transferPlace !== atmosphere.version) {
      this.transferPlace = atmosphere.version;
      dispatch(
        encoder,
        this.p.skyTransfer,
        TRANSFER_WIDTH / 8,
        this.transfer.height / 8,
        atmosphere.group,
        this.transferGroup,
        timer?.pass(this.p.skyTransfer.label),
      );
    }
    if (import.meta.env.DEV) descriptor.timestampWrites = timer?.pass('scene');
    const pass = encoder.beginRenderPass(descriptor);
    pass.setBindGroup(0, atmosphere.group);
    pass.setBindGroup(1, group);
    if (!this.rectangles && !this.whole) {
      pass.setPipeline(this.p.scene);
      pass.draw(3);
    } else {
      const { bounds } = this,
        { width, height } = frame.view;
      const within = (x: number, y: number, w: number, h: number) => {
        if (w <= 0 || h <= 0) return;
        pass.setScissorRect(x, y, w, h);
        pass.draw(3);
      };
      if (!this.whole) {
        // Above, below and beside the largest rectangle. The others are drawn over.
        const x = bounds[0]!,
          y = bounds[1]!,
          w = bounds[2]!,
          h = bounds[3]!;
        pass.setPipeline(this.discInView ? this.p.sceneBeside : this.p.scene);
        within(0, 0, width, y);
        within(0, y + h, width, height - y - h);
        within(0, y, x, h);
        within(x + w, y, width - x - w, h);
      }
      // Each rectangle draws its pixels anew with all the sources, so that where two overlap both hold the same.
      pass.setPipeline(this.discInView ? this.p.sceneDetail : this.p.sceneFields);
      if (this.whole) pass.draw(3);
      else
        for (let i = 0; i < 4 * this.rectangles; i += 4)
          within(bounds[i]!, bounds[i + 1]!, bounds[i + 2]!, bounds[i + 3]!);
    }
    pass.end();
    s.valid = true;
    // Only the disc is in the mask. Offscreen glare remains in the display pass.
    s.lunar = this.moonInView;
    s.cssHeight = cssHeight;
    s.flags = flags;
    s.milkyWayScale = options.milkyWayScale;
    s.skyVersion = skyVersion;
    s.lightingVersion = inputs.version;
    copyInto(s.sun, frame.sunDrawn.direction);
    copyInto(s.moon, frame.moonDrawn.direction);
    for (let r = 0; r < 3; r++) copyInto(s.galactic[r]!, galactic[r]!);
  }
}

/** The light of the stars that are never drawn, and that of the survey's levels where they are not (starlight.ts). */
export interface Starlight {
  faint: GPUTexture;
  levels: GPUTexture;
}
export function destroyStarlight({ faint, levels }: Starlight) {
  faint.destroy();
  levels.destroy();
}

/**
 * The starlight that is not drawn (tools/build-milkyway.mts) as linear quantities: r = surface brightness in S10(V),
 * g = S10 × 10⁴ K / T (milkyWayMap.ts), and S10 of the survey's levels, a channel each. Decoded and filtered in a
 * worker, and written by `pace`.
 */
export async function loadMilkyWay(device: GPUDevice, signal: AbortSignal, pace?: Pace): Promise<Starlight> {
  const [image, hyg, gaia] = (
    await Promise.all([
      readAsset(root('data/milkyway.avif'), signal, 22),
      readAsset(root('data/starlight-hyg.avif'), signal, 22),
      readAsset(root('data/starlight-gaia.avif'), signal, 22),
    ])
  ).map((bytes) => new Blob([bytes], { type: 'image/avif' })) as [Blob, Blob, Blob];
  const { mips, light } = await decode<{ mips: MipLevel[]; light: Uint16Array<ArrayBuffer> }>(
    { kind: 'milky way', image, hyg, gaia },
    signal,
  );
  const faint = await floatTexture(device, 'milky way', 'rg16float', 4, mips, signal, pace);
  try {
    const { width, height } = LEVEL_LIGHT,
      own = [{ width, height, data: light }];
    return { faint, levels: await floatTexture(device, 'light of the levels', 'rgba16float', 8, own, signal, pace) };
  } catch (error) {
    faint.destroy();
    throw error;
  }
}

/**
 * The map of the lunar surface (moonMap.ts): its reflectance with mips for the disc, and one level of it for the photometry, both
 * made in a worker.
 */
export async function loadMoonAlbedo(
  device: GPUDevice,
  signal: AbortSignal,
  pace?: Pace,
): Promise<{ texture: GPUTexture; map: AlbedoMap }> {
  const bytes = await readAsset(root('textures/moon.webp'), signal, 4);
  const image = new Blob([bytes], { type: 'image/webp' });
  const { map, levels } = await decode<{ map: AlbedoMap; levels: MoonLevel[] }>({ kind: 'moon', image }, signal);
  return { texture: await floatTexture(device, 'moon albedo', 'r16float', 2, levels, signal, pace), map };
}

/** A texture of half floats with its mip chain, written in parts. */
async function floatTexture(
  device: GPUDevice,
  label: string,
  format: GPUTextureFormat,
  texelBytes: number,
  levels: readonly (MipLevel | MoonLevel)[],
  signal: AbortSignal,
  pace?: Pace,
): Promise<GPUTexture> {
  signal.throwIfAborted();
  const texture = device.createTexture({
    label,
    size: [levels[0]!.width, levels[0]!.height],
    format,
    mipLevelCount: levels.length,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  try {
    await writeLevelsInParts(device, texture, levels, texelBytes, signal, pace);
    return texture;
  } catch (error) {
    texture.destroy();
    throw error;
  }
}
