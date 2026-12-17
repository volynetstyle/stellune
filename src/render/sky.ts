// The sky map on the GPU: the radiance of the sky in every direction (skymap.wgsl) for one position of the Sun and the
// Moon, in tiles filled as the view uncovers them. Two maps: the live one, which the frame
// reads, and the one being built for where the sources have moved, a band of tiles per frame, swapped in once whole.
// When the landscape is lit, a finished map also gives the spectral sky and its spherical harmonics (sh.wgsl).
import { angle, copyInto, dot, type Vec3 } from '../astro/vec.ts';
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
  const az = (id % 64 + 0.5) * Math.PI / 32;
  const s = 1 - (Math.floor(id / 64) + 0.5) / 16;
  const el = Math.sign(s) * s * s * Math.PI / 2;
  const dir: Vec3 = [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
  // Include the full filter footprint plus numerical margin. Move first
  // along the central parallel, then along the meridian to the furthest row.
  const ds = 5 / 128;
  const radius = Math.cos(el) * 5 * Math.PI / 256 + Math.PI * ds * (Math.abs(s) + ds / 2);
  return { dir, radius };
});

export interface Camera {
  forward: Vec3; right: Vec3; up: Vec3;
  width: number; height: number; pixelAngle: number; k: number; margin: number;
}

/** Conservative intersection of the camera with the spherical atlas. Includes
 * the same sprite margin as points.wgsl (the background under a star matters).
 * Uses no longitude intervals, including at north and either pole. */
export function visibleTiles(v: Camera, out: Uint32Array) {
  const x = (v.width / 2 + v.margin) * v.pixelAngle;
  const y = (v.height / 2 + v.margin) * v.pixelAngle;
  const corner = v.k * Math.atan(Math.hypot(x, y) / v.k);
  const cos = Math.cos(corner), sin = Math.sin(corner);
  // For 1 <= k <= 2, sin(theta) / rho <= (1 + cos(theta)) / 2.
  // Thus each edge is bounded by a plane even for views wider than 180°.
  const a = x / 2, b = y / 2;
  const dx = Math.hypot(1, a), dy = Math.hypot(1, b);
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

/** The bounds of visibleTiles for one cap of an angular radius around `dir`, which may reach the image itself. */
export function capInView(v: Camera, dir: Vec3, radius: number) {
  const x = (v.width * v.pixelAngle) / 2, y = (v.height * v.pixelAngle) / 2;
  const corner = v.k * Math.atan(Math.hypot(x, y) / v.k);
  const c = dot(dir, v.forward);
  if (angle(dir, v.forward) > corner + radius) return false;
  return Math.abs(dot(dir, v.right)) <= (x / 2) * (1 + c) + Math.hypot(1, x / 2) * radius &&
    Math.abs(dot(dir, v.up)) <= (y / 2) * (1 + c) + Math.hypot(1, y / 2) * radius;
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

/** Spread small source movements over this many frames, then swap the result in. */
const SKY_BANDS = 8;
const SPECTRAL_SIZE = [64, 32] as const;
/** A source's spectrum with no light (the Moon by day, in the sky map). */
const NO_LIGHT: number[] = new Array(16).fill(0);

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
  /** Whether the spectral sky and its harmonics (the light on the landscape) match the live map. */
  private terrainLit = false;
  private state: { built?: SkySnapshot; next?: SkySnapshot; band: number; dirty: boolean; version: number } = {
    band: 0,
    dirty: true,
    version: 0,
  };

  constructor(private readonly device: GPUDevice, readonly p: Pipelines) {
    const T = GPUTextureUsage, B = GPUBufferUsage;
    this.spectral = device.createTexture({
      label: 'spectral sky', size: [...SPECTRAL_SIZE, 4], format: 'rgba32float', usage: T.TEXTURE_BINDING | T.STORAGE_BINDING,
    });
    this.harmonics = device.createBuffer({ label: 'sky SH', size: 144 * 4, usage: B.STORAGE });
    const spectral = this.spectral.createView({ dimension: '2d-array' });
    const writer = (index: 0 | 1): SkyWriter => {
      const texture = device.createTexture({
        label: 'sky map', size: [...SKY_SIZE], format: 'rgba32float', usage: T.TEXTURE_BINDING | T.STORAGE_BINDING | T.COPY_SRC,
      });
      const coverage = new SkyCoverage();
      const snapshot: SkySnapshot = { sun: [0, 0, 1], moon: [0, 0, 1], moonY: 0, writer: new StructWriter(160) };
      const sources = uniformBuffer(device, 'sources', snapshot.writer.bytes);
      const tiles = device.createBuffer({ label: 'sky tiles', size: coverage.work.byteLength, usage: B.STORAGE | B.COPY_DST });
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
  /** The atmosphere changed: build the map again before the next frame reads it. */
  invalidate() {
    this.state.dirty = true;
  }
  /** The view moved: the tiles it now intersects. */
  setVisible(camera: Camera) {
    this.visibleCount = visibleTiles(camera, this.visible);
  }

  /** Fills these tiles of the live map, if it has been built (the checks read directions outside the view). */
  fillLive(encoder: GPUCommandEncoder, atmosphere: GPUBindGroup, tiles: Uint32Array<ArrayBuffer>) {
    if (this.state.built) this.fill(encoder, atmosphere, this.live, this.state.built, TILE_COUNT, undefined, tiles, tiles.length);
  }

  private snapshot({ snapshot }: SkyWriter, l: LightingState, sunUp: boolean): SkySnapshot {
    const w = snapshot.writer.reset();
    writeSource(w, l.sun);
    w.vec3(l.moon.direction).float(l.moon.angularRadius).s16(sunUp ? NO_LIGHT : l.moon.irradiance);
    copyInto(snapshot.sun, l.sun.direction);
    copyInto(snapshot.moon, l.moon.direction);
    snapshot.moonY = l.moon.irradiance[6]!;
    return snapshot;
  }

  private fill(
    encoder: GPUCommandEncoder, atmosphere: GPUBindGroup, writer: SkyWriter, snap: SkySnapshot, limit = TILE_COUNT, timer?: GpuTimer,
    tiles = this.visible, count = this.visibleCount,
  ) {
    const n = writer.coverage.collect(tiles, count, limit);
    if (!n) return;
    this.device.queue.writeBuffer(writer.sources, 0, snap.writer.end());
    this.device.queue.writeBuffer(writer.tiles, 0, writer.coverage.work, 0, n);
    dispatch(encoder, this.p.skyMap, n, 1, atmosphere, writer.group, timer?.pass(this.p.skyMap.label));
  }

  private finish(encoder: GPUCommandEncoder, atmosphere: GPUBindGroup, snap: SkySnapshot, writer: SkyWriter, terrain: boolean, timer?: GpuTimer) {
    if (writer === this.building) {
      this.building = this.live;
      this.live = writer;
    }
    if (terrain) {
      const [w, h] = SPECTRAL_SIZE;
      dispatch(encoder, this.p.spectralSky, w / 8, h / 8, atmosphere, writer.group, timer?.pass(this.p.spectralSky.label));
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

  /**
   * Brings the maps to the sources of `l`. A large movement, a new atmosphere or a reset adaptation rebuilds the live
   * map now; a small one builds the other over SKY_BANDS frames. A camera move can uncover tiles in both: today's
   * holes are filled before drawing, and every newly visible tile is finished before a swap.
   */
  update(
    encoder: GPUCommandEncoder, atmosphere: GPUBindGroup, l: LightingState, sunUp: boolean, terrain: boolean,
    viewChanged: boolean, resetAdaptation: boolean, timer?: GpuTimer,
  ) {
    const ss = this.state, built = ss.built;
    const movement = !built ? Infinity : Math.max(
      angle(built.sun, l.sun.direction) / 1.5e-4,
      angle(built.moon, l.moon.direction) / 1e-3,
      Math.abs(l.moon.irradiance[6]! / built.moonY - 1) / 0.01,
    );
    if (!built || ss.dirty || (terrain && !this.terrainLit) || movement > 60 || (resetAdaptation && (ss.next || movement > 1))) {
      const snap = this.snapshot(this.live, l, sunUp);
      this.live.coverage.reset();
      this.fill(encoder, atmosphere, this.live, snap, TILE_COUNT, timer);
      this.finish(encoder, atmosphere, snap, this.live, terrain, timer);
      return;
    }
    if (!ss.next && movement > 1) {
      ss.next = this.snapshot(this.building, l, sunUp);
      this.building.coverage.reset();
    }
    if (ss.next) {
      const last = ++ss.band === SKY_BANDS;
      const budget = last ? TILE_COUNT : Math.ceil(this.visibleCount / SKY_BANDS);
      this.fill(encoder, atmosphere, this.building, ss.next, budget, timer);
      if (last) {
        this.finish(encoder, atmosphere, ss.next, this.building, terrain, timer);
        return;
      }
    }
    if (viewChanged) this.fill(encoder, atmosphere, this.live, built, TILE_COUNT, timer);
  }
}
