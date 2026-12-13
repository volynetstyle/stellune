// The sky map on the GPU: the radiance of the sky in every direction (skymap.wgsl) for one position of the Sun and the
// Moon, in tiles (src/render/skyTiles.ts) filled as the view uncovers them. Two maps: the live one, which the frame
// reads, and the one being built for where the sources have moved, a band of tiles per frame, swapped in once whole.
// When the landscape is lit, a finished map also gives the spectral sky and its spherical harmonics (sh.wgsl).
import { angle, type Vec3 } from '../astro/vec.ts';
import { bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import { SKY_SIZE, SkyCoverage, TILE_COUNT, visibleTiles, type Camera } from './skyTiles.ts';
import type { LightingState, Source } from './state.ts';
import type { GpuTimer } from './timer.ts';

/** Spread small source movements over this many frames, then swap the result in. */
const SKY_BANDS = 8;
const SPECTRAL_SIZE = [64, 32] as const;
/** A source's spectrum with no light (the Moon by day, in the sky map). */
const NO_LIGHT: number[] = new Array(16).fill(0);

/** One map: its texture, the sources it is lit by, the tiles to fill this frame and which are filled. */
export interface SkyWriter {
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
  readonly moonY: number;
  readonly sources: ArrayBuffer;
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
  private readonly sources = new StructWriter(160);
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

  constructor(private readonly device: GPUDevice, private readonly p: Pipelines) {
    const T = GPUTextureUsage, B = GPUBufferUsage;
    this.spectral = device.createTexture({
      label: 'spectral sky', size: [...SPECTRAL_SIZE, 4], format: 'rgba32float', usage: T.TEXTURE_BINDING | T.STORAGE_BINDING,
    });
    this.harmonics = device.createBuffer({ label: 'sky SH', size: 144 * 4, usage: B.STORAGE });
    const spectral = this.spectral.createView({ dimension: '2d-array' });
    const writer = (): SkyWriter => {
      const texture = device.createTexture({
        label: 'sky map', size: [...SKY_SIZE], format: 'rgba32float', usage: T.TEXTURE_BINDING | T.STORAGE_BINDING | T.COPY_SRC,
      });
      const coverage = new SkyCoverage();
      const sources = uniformBuffer(device, 'sources', this.sources.bytes);
      const tiles = device.createBuffer({ label: 'sky tiles', size: coverage.work.byteLength, usage: B.STORAGE | B.COPY_DST });
      const group = bindGroup(device, 'sky out', p.skyLayout, [sources, texture.createView(), spectral, tiles]);
      return { texture, sources, tiles, group, coverage };
    };
    this.writers = [writer(), writer()];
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

  private snapshot(l: LightingState, sunUp: boolean): SkySnapshot {
    const w = this.sources.reset();
    writeSource(w, l.sun);
    w.vec3(l.moon.direction).float(l.moon.angularRadius).s16(sunUp ? NO_LIGHT : l.moon.irradiance);
    return {
      sun: [...l.sun.direction],
      moon: [...l.moon.direction],
      moonY: l.moon.irradiance[6]!,
      sources: w.end().slice(0),
    };
  }

  private fill(
    encoder: GPUCommandEncoder, atmosphere: GPUBindGroup, writer: SkyWriter, snap: SkySnapshot, limit = TILE_COUNT, timer?: GpuTimer,
    tiles = this.visible, count = this.visibleCount,
  ) {
    const n = writer.coverage.collect(tiles, count, limit);
    if (!n) return;
    this.device.queue.writeBuffer(writer.sources, 0, snap.sources);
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
    this.state = { built: snap, next: undefined, band: 0, dirty: false, version: this.state.version + 1 };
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
      const snap = this.snapshot(l, sunUp);
      this.live.coverage.reset();
      this.fill(encoder, atmosphere, this.live, snap, TILE_COUNT, timer);
      this.finish(encoder, atmosphere, snap, this.live, terrain, timer);
      return;
    }
    if (!ss.next && movement > 1) {
      ss.next = this.snapshot(l, sunUp);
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
