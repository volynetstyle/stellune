// The sky map on the GPU: the radiance of the sky in every direction (skymap.wgsl) for one position of the Sun and the
// Moon, in tiles filled as the view uncovers them. Two maps: the live one, which the frame
// reads, and the one being built for where the sources have moved, a band of tiles per frame, swapped in once whole.
// When the landscape is lit, a finished map also gives the spectral sky and its spherical harmonics (sh.wgsl).
import { angle, copyInto, dot, norm, type Vec3 } from '../astro/vec.ts';
import { bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import type { LightingState, Source } from './state.ts';
import type { GpuTimer } from './timer.ts';

// The atlas is sampled bilinearly in scene.wgsl. Each workgroup owns 8 × 8
// texels. A further 32 groups gather the exact 64 × 32 samples of adapt.wgsl.
export const SKY_SIZE = [512, 256] as const;
export const TILE_COUNT = 64 * 32;
const METER_GROUPS = 32;
const tileCaps = Array.from({ length: TILE_COUNT }, (_, id) => {
  const az = (((id % 64) + 0.5) * Math.PI) / 32;
  const s = 1 - (Math.floor(id / 64) + 0.5) / 16;
  const el = (Math.sign(s) * s * s * Math.PI) / 2;
  const dir: Vec3 = [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
  // Include the full filter footprint plus numerical margin. Move first
  // along the central parallel, then along the meridian to the furthest row.
  const ds = 5 / 128;
  const radius = (Math.cos(el) * 5 * Math.PI) / 256 + Math.PI * ds * (Math.abs(s) + ds / 2);
  return { dir, radius };
});

export interface Camera {
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  width: number;
  height: number;
  pixelAngle: number;
  k: number;
  margin: number;
}

/** Conservative intersection of the camera with the spherical atlas. Includes
 * the same sprite margin as points.wgsl (the background under a star matters).
 * Uses no longitude intervals, including at north and either pole. */
export function visibleTiles(v: Camera, out: Uint32Array) {
  const x = (v.width / 2 + v.margin) * v.pixelAngle;
  const y = (v.height / 2 + v.margin) * v.pixelAngle;
  const corner = v.k * Math.atan(Math.hypot(x, y) / v.k);
  const cos = Math.cos(corner),
    sin = Math.sin(corner);
  // For 1 <= k <= 2, sin(theta) / rho <= (1 + cos(theta)) / 2.
  // Thus each edge is bounded by a plane even for views wider than 180°.
  const a = x / 2,
    b = y / 2;
  const dx = Math.hypot(1, a),
    dy = Math.hypot(1, b);
  let n = 0;
  for (let id = 0; id < TILE_COUNT; id++) {
    const { dir, radius } = tileCaps[id]!;
    const c = dot(dir, v.forward);
    // cos(corner + radius) >= cos(corner) - radius*sin(corner) - radius²/2.
    if (c < cos - radius * (sin + radius / 2)) continue;
    if (Math.abs(dot(dir, v.right)) > a * (1 + c) + dx * radius) continue;
    if (Math.abs(dot(dir, v.up)) > b * (1 + c) + dy * radius) continue;
    out[n++] = id;
  }
  return n;
}

/** What stands before the sky: a landscape, as far as it matters here (landscape.ts). */
export interface Ground {
  /** Per bin of azimuth from `north`, rad: the elevation below which every texel of the photograph is wholly covered. */
  readonly opaque: Float32Array;
  readonly north: number;
  readonly top: number;
  readonly texture: { readonly height: number };
}

const elevationOf = (row: number) => {
  const s = 1 - row / (SKY_SIZE[1] / 2);
  return (Math.sign(s) * s * s * Math.PI) / 2;
};

/**
 * Whether nothing on screen can depend on a tile, because the ground is before it. The map has two readers besides the
 * eye, which has texels of its own (skymap.wgsl):
 *   - points.wgsl reads the nearest texel behind a star or a body, only above the apparent horizon. So the tile has to
 *     lie wholly below it. A mountain is not enough: the wings of a star behind its ridge show over it;
 *   - scene.wgsl mixes four texels where the ground's coverage is not 1. So every texel of the ground that the sampler
 *     takes for a pixel which reads this tile has to be wholly covered.
 * A pixel spans at most `pixelAngle`, √2 / cos e times as much of the photograph along its longer side. However the
 * sampler trades anisotropy for a coarser level, it reaches half of that and 1.5 texels of a level twice as coarse:
 * 3.5 of it. Six more texels are for its rounding and for a photograph that was halved at load.
 */
export function behindGround(id: number, ground: Ground, pixelAngle: number, horizonSin: number) {
  const { opaque, north } = ground,
    bins = opaque.length,
    row = 8 * Math.floor(id / 64),
    column = 8 * (id % 64);
  if (!bins || !(Math.sin(elevationOf(row)) < horizonSin - 1e-3)) return false;
  // Pixels that take a texel of the tile lie within half a texel of it.
  const highest = elevationOf(row - 0.5),
    lowest = elevationOf(Math.min(SKY_SIZE[1], row + 8.5));
  const reach =
    (3.5 * Math.SQRT2 * pixelAngle) / Math.cos(lowest) + (6 * (ground.top + Math.PI / 2)) / ground.texture.height;
  const limit = highest + reach,
    turn = 2 * Math.PI;
  if (!(reach < Math.PI)) return false;
  const first = Math.floor(((((column - 0.5) / SKY_SIZE[0]) * turn - north - reach) / turn) * bins);
  const last = Math.min(
    first + bins - 1,
    Math.floor(((((column + 8.5) / SKY_SIZE[0]) * turn - north + reach) / turn) * bins),
  );
  for (let b = first; b <= last; b++) if (!(limit < opaque[((b % bins) + bins) % bins]!)) return false;
  return true;
}

/** Tracks one instant. The camera can change while another instant is being built. */
export class SkyCoverage {
  readonly work = new Uint32Array(TILE_COUNT + METER_GROUPS);
  private readonly ready = new Uint8Array(TILE_COUNT);
  private meter = false;

  reset() {
    this.ready.fill(0);
    this.meter = false;
  }

  collect(tiles: Uint32Array, count: number, limit = TILE_COUNT) {
    let n = 0;
    for (let i = 0; i < count && n < limit; i++) {
      const id = tiles[i]!;
      if (this.ready[id]) continue;
      this.ready[id] = 1;
      this.work[n++] = id;
    }
    if (!this.meter) {
      for (let i = 0; i < METER_GROUPS; i++) this.work[n++] = TILE_COUNT + i;
      this.meter = true;
    }
    return n;
  }
}

/** The most frames that a map is built over, for sources that hardly move. */
const SKY_BANDS = 8;
/** How far the sources may be from where the map on screen has them, in steps of `movement`: 0.26° for the Sun. */
const SKY_ERROR = 30;
/** Beyond this the sources have jumped, and the map is built at once. */
const SKY_JUMP = 60;
/** Steps: the movement that asks for a new map. Of the Sun's and the Moon's directions, rad, and the Moon's light. */
const SUN_STEP = 1.5e-4,
  MOON_STEP = 1e-3,
  MOONLIGHT_STEP = 0.01;

/**
 * The frames to build a map over when the sources move by `speed` steps a frame. It is on screen from the last of them
 * until the next map is whole, n frames. Built for the middle of that time it is at most (n − 1) / 2 frames off.
 */
export const skyBands = (speed: number) => Math.max(1, Math.min(SKY_BANDS, Math.floor(1 + (2 * SKY_ERROR) / speed)));
/** Frames from the first of n that build a map to the middle of its time on screen. */
export const skyLead = (n: number) => 1.5 * (n - 1);
/** Where a source that went from `before` to `now` in a frame is after `frames` more. */
export function ahead(out: Vec3, before: Vec3, now: Vec3, frames: number): Vec3 {
  for (let i = 0; i < 3; i++) out[i] = now[i]! + (now[i]! - before[i]!) * frames;
  const length = norm(out);
  for (let i = 0; i < 3; i++) out[i]! /= length;
  return out;
}
const SPECTRAL_SIZE = [64, 32] as const;
/** A source's spectrum with no light (the Moon by day, in the sky map). */
const NO_LIGHT = new Array<number>(16).fill(0);

/** One map: its texture, the sources it is lit by, the tiles to fill this frame and which are filled. */
interface SkyWriter {
  readonly index: 0 | 1;
  readonly snapshot: SkySnapshot;
  texture: GPUTexture;
  sources: GPUBuffer;
  tiles: GPUBuffer;
  group: GPUBindGroup;
  coverage: SkyCoverage;
}
/** The sources a map is lit by: copies of their directions, the Moon's Y irradiance, the uniform written. */
interface SkySnapshot {
  readonly sun: Vec3;
  readonly moon: Vec3;
  moonY: number;
  readonly writer: StructWriter;
}

/** How far these sources are from where a map has them, in steps of `movement`. */
const stepsOff = (map: SkySnapshot, sun: Vec3, moon: Vec3, moonY: number) =>
  Math.max(
    angle(map.sun, sun) / SUN_STEP,
    angle(map.moon, moon) / MOON_STEP,
    Math.abs(moonY / map.moonY - 1) / MOONLIGHT_STEP,
  );

/** A source as WGSL Source: direction, angular radius, 16 bands of irradiance. */
export function writeSource(w: StructWriter, s: Source) {
  return w.vec3(s.direction).float(s.angularRadius).s16(s.irradiance);
}

export class SkyMap {
  /** The spectral sky (rgba32float array) and its harmonics: the light on the landscape. */
  private readonly spectral: GPUTexture;
  readonly harmonics: GPUBuffer;
  private readonly shGroup: GPUBindGroup;
  /** Both maps, in a fixed order, for binding each once. */
  readonly writers: readonly [SkyWriter, SkyWriter];
  live: SkyWriter;
  private building: SkyWriter;
  /** The tiles the view intersects. */
  private readonly visible = new Uint32Array(TILE_COUNT);
  private visibleCount = 0;
  /** For each tile whether behindGround() holds: 0 not asked yet, 1 yes, 2 no. A view that turns asks the same of it again. */
  private readonly hidden = new Uint8Array(TILE_COUNT);
  private readonly hiddenFor = { ground: undefined as Ground | undefined, pixelAngle: NaN, horizonSin: NaN };
  /** Whether the spectral sky and its harmonics (the light on the landscape) match the live map. */
  private terrainLit = false;
  private state: {
    built?: SkySnapshot;
    next?: SkySnapshot;
    band: number;
    bands: number;
    dirty: boolean;
    version: number;
  } = {
    band: 0,
    bands: SKY_BANDS,
    dirty: true,
    version: 0,
  };
  /** The sources in the last frame, for their speed, and where they are expected. */
  private readonly last = { sun: [0, 0, 0] as Vec3, moon: [0, 0, 0] as Vec3 };
  private readonly expected = { sun: [0, 0, 1] as Vec3, moon: [0, 0, 1] as Vec3 };

  constructor(
    private readonly device: GPUDevice,
    readonly p: Pipelines,
  ) {
    const T = GPUTextureUsage,
      B = GPUBufferUsage;
    this.spectral = device.createTexture({
      label: 'spectral sky',
      size: [...SPECTRAL_SIZE, 4],
      format: 'rgba32float',
      usage: T.TEXTURE_BINDING | T.STORAGE_BINDING,
    });
    this.harmonics = device.createBuffer({ label: 'sky SH', size: 144 * 4, usage: B.STORAGE });
    const spectral = this.spectral.createView({ dimension: '2d-array' });
    const writer = (index: 0 | 1): SkyWriter => {
      const texture = device.createTexture({
        label: 'sky map',
        size: [...SKY_SIZE],
        format: 'rgba32float',
        usage: T.TEXTURE_BINDING | T.STORAGE_BINDING | T.COPY_SRC,
      });
      const coverage = new SkyCoverage();
      const snapshot: SkySnapshot = { sun: [0, 0, 1], moon: [0, 0, 1], moonY: 0, writer: new StructWriter(160) };
      const sources = uniformBuffer(device, 'sources', snapshot.writer.bytes);
      const tiles = device.createBuffer({
        label: 'sky tiles',
        size: coverage.work.byteLength,
        usage: B.STORAGE | B.COPY_DST,
      });
      const group = bindGroup(device, 'sky out', p.skyLayout, [sources, texture.createView(), spectral, tiles]);
      return { index, snapshot, texture, sources, tiles, group, coverage };
    };
    this.writers = [writer(0), writer(1)];
    [this.live, this.building] = this.writers;
    this.shGroup = bindGroup(device, 'sh', p.shLayout, [spectral, this.harmonics]);
  }

  /** Grows with every finished map. */
  get version() {
    return this.state.version;
  }
  /** The luminance of the map on screen in an apparent direction of the view, cd/m²: the texel that points.wgsl reads. */
  async luminance(dir: Vec3): Promise<number> {
    const [width, height] = SKY_SIZE,
      s = Math.sign(dir[2]) * Math.sqrt(Math.abs(Math.asin(Math.max(-1, Math.min(1, dir[2])))) / (0.5 * Math.PI)),
      turn = Math.atan2(dir[0], dir[1]) / (2 * Math.PI);
    const x = Math.min(width - 1, Math.floor((turn - Math.floor(turn)) * width)),
      y = Math.max(0, Math.min(height - 1, Math.floor(0.5 * (1 - s) * height)));
    const buffer = this.device.createBuffer({
      label: 'sky luminance',
      size: 16,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    const encoder = this.device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: this.live.texture, origin: [x, y] }, { buffer }, [1, 1]);
    this.device.queue.submit([encoder.finish()]);
    try {
      await buffer.mapAsync(GPUMapMode.READ);
      return new Float32Array(buffer.getMappedRange())[1]!;
    } finally {
      buffer.destroy();
    }
  }
  /** The atmosphere changed: build the map again before the next frame reads it. */
  invalidate() {
    this.state.dirty = true;
  }
  /** The view, the ground or the horizon changed: the tiles that something on screen may depend on. */
  setVisible(camera: Camera, ground?: Ground, horizonSin = 0) {
    const { visible } = this,
      all = visibleTiles(camera, visible);
    let n = all;
    if (ground) {
      n = 0;
      const { hidden, hiddenFor: of } = this,
        { pixelAngle } = camera;
      if (of.ground !== ground || of.pixelAngle !== pixelAngle || of.horizonSin !== horizonSin) {
        hidden.fill(0);
        of.ground = ground;
        of.pixelAngle = pixelAngle;
        of.horizonSin = horizonSin;
      }
      for (let i = 0; i < all; i++) {
        const id = visible[i]!;
        if ((hidden[id] ||= behindGround(id, ground, pixelAngle, horizonSin) ? 1 : 2) === 2) visible[n++] = id;
      }
    }
    this.visibleCount = n;
  }

  /** Fills these tiles of the live map, if it has been built (the checks read directions outside the view). */
  fillLive(encoder: GPUCommandEncoder, atmosphere: GPUBindGroup, tiles: Uint32Array<ArrayBuffer>) {
    if (this.state.built)
      this.fill(encoder, atmosphere, this.live, this.state.built, TILE_COUNT, undefined, tiles, tiles.length);
  }

  private snapshot(
    { snapshot }: SkyWriter,
    l: LightingState,
    sunUp: boolean,
    sun = l.sun.direction,
    moon = l.moonlight,
  ): SkySnapshot {
    const w = snapshot.writer.reset();
    w.vec3(sun).float(l.sun.angularRadius).s16(l.sun.irradiance);
    w.vec3(moon)
      .float(l.moon.angularRadius)
      .s16(sunUp ? NO_LIGHT : l.moon.irradiance);
    copyInto(snapshot.sun, sun);
    copyInto(snapshot.moon, moon);
    snapshot.moonY = l.moon.irradiance[6]!;
    return snapshot;
  }

  private fill(
    encoder: GPUCommandEncoder,
    atmosphere: GPUBindGroup,
    writer: SkyWriter,
    snap: SkySnapshot,
    limit = TILE_COUNT,
    timer?: GpuTimer,
    tiles = this.visible,
    count = this.visibleCount,
  ) {
    const n = writer.coverage.collect(tiles, count, limit);
    if (!n) return;
    this.device.queue.writeBuffer(writer.sources, 0, snap.writer.end());
    this.device.queue.writeBuffer(writer.tiles, 0, writer.coverage.work, 0, n);
    dispatch(encoder, this.p.skyMap, n, 1, atmosphere, writer.group, timer?.pass(this.p.skyMap.label));
  }

  private finish(
    encoder: GPUCommandEncoder,
    atmosphere: GPUBindGroup,
    snap: SkySnapshot,
    writer: SkyWriter,
    terrain: boolean,
    timer?: GpuTimer,
  ) {
    if (writer === this.building) {
      this.building = this.live;
      this.live = writer;
    }
    if (terrain) {
      const [w, h] = SPECTRAL_SIZE;
      dispatch(
        encoder,
        this.p.spectralSky,
        w / 8,
        h / 8,
        atmosphere,
        writer.group,
        timer?.pass(this.p.spectralSky.label),
      );
      dispatch(encoder, this.p.sh, 16, 1, this.shGroup, undefined, timer?.pass(this.p.sh.label));
    }
    this.terrainLit = terrain;
    const ss = this.state;
    ss.built = snap;
    ss.next = undefined;
    ss.band = 0;
    ss.dirty = false;
    ss.version++;
  }

  /** Where the sources are expected `frames` after this one, by their way since the last. */
  private expect(sun: Vec3, moon: Vec3, frames: number) {
    const { last, expected } = this;
    ahead(expected.sun, last.sun, sun, frames);
    ahead(expected.moon, last.moon, moon, frames);
  }

  /**
   * Brings the maps to the sources of `l`. A jump, a new atmosphere or an eye that starts anew rebuilds the live map now.
   * Steady motion builds the other, an equal part in each frame, for where the sources will be when it is shown. The
   * faster they move, the fewer frames it takes. `uncovered`: setVisible was called, which can add tiles to both: today's holes are filled before
   * drawing, and every newly visible tile is finished before a swap.
   */
  update(
    encoder: GPUCommandEncoder,
    atmosphere: GPUBindGroup,
    l: LightingState,
    sunUp: boolean,
    terrain: boolean,
    uncovered: boolean,
    resetAdaptation: boolean,
    timer?: GpuTimer,
  ) {
    const ss = this.state,
      built = ss.built,
      { last, expected } = this;
    const sun = l.sun.direction,
      moon = l.moonlight;
    const speed = Math.max(angle(last.sun, sun) / SUN_STEP, angle(last.moon, moon) / MOON_STEP);
    const moonY = l.moon.irradiance[6]!,
      bands = skyBands(speed);
    if (ss.next) {
      // Time has stopped or changed its pace: the map would be for a sky that does not come.
      this.expect(sun, moon, skyLead(ss.bands) - ss.band);
      if (stepsOff(ss.next, expected.sun, expected.moon, moonY) > SKY_ERROR) {
        ss.next = undefined;
        ss.band = 0;
      }
    }
    this.expect(sun, moon, skyLead(bands));
    copyInto(last.sun, sun);
    copyInto(last.moon, moon);
    // The map that this frame will show.
    const shown = ss.next && ss.band + 1 === ss.bands ? ss.next : built;
    const movement = shown ? stepsOff(shown, sun, moon, moonY) : Infinity;
    if (
      !built ||
      ss.dirty ||
      (terrain && !this.terrainLit) ||
      movement > SKY_JUMP ||
      (resetAdaptation && (ss.next || movement > 1))
    ) {
      const snap = this.snapshot(this.live, l, sunUp);
      this.live.coverage.reset();
      this.fill(encoder, atmosphere, this.live, snap, TILE_COUNT, timer);
      this.finish(encoder, atmosphere, snap, this.live, terrain, timer);
      return;
    }
    if (!ss.next && stepsOff(built, expected.sun, expected.moon, moonY) > 1) {
      ss.next = this.snapshot(this.building, l, sunUp, expected.sun, expected.moon);
      ss.bands = bands;
      this.building.coverage.reset();
    }
    if (ss.next) {
      const whole = ++ss.band === ss.bands;
      const budget = whole ? TILE_COUNT : Math.ceil(this.visibleCount / ss.bands);
      this.fill(encoder, atmosphere, this.building, ss.next, budget, timer);
      if (whole) {
        this.finish(encoder, atmosphere, ss.next, this.building, terrain, timer);
        return;
      }
    }
    if (uncovered) this.fill(encoder, atmosphere, this.live, built, TILE_COUNT, timer);
  }
}
