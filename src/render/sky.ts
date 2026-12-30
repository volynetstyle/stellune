// The sky map on the GPU: the radiance of the sky in every direction (skymap.wgsl) for one position of the Sun and the
// Moon, in tiles filled as the view uncovers them. Its light is mixed from the skies that skyTable.ts keeps of the place, so
// that the sources may move in every frame. A frame makes only what is missing of those four around each source. When that is
// more than it has time for, every second sky stands in for them until they are there, if less is missing of those.
import { angle, copyInto, DEG, dot, type Vec3 } from '../astro/vec.ts';
import { relightInto } from '../physics/relight.ts';
import type { Atmosphere } from './atmosphere.ts';
import { bindGroup, StructWriter, uniformBuffer } from './gpu.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import {
  MIXED_BYTES,
  QUARTER_GROUPS,
  QUARTERS,
  shareInto,
  SLICES,
  STAND_IN,
  type Near,
  type Share,
  type SkyTable,
} from './skyTable.ts';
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

/** Movements that ask for the light of a new instant: of the Sun's and the Moon's directions, rad, and the Moon's light. In
 *  twilight the sky changes by 0.3 % over the first. */
const SUN_STEP = 5e-5,
  MOON_STEP = 3e-4,
  MOONLIGHT_STEP = 0.003;
/** The Moon’s height, degrees, under which its light is lost in the night’s own: a thousandth of it even at the horizon. */
const MOON_LOWEST = -13;
/** A source that rises or sets by more than this in a frame, rad, comes to another slice every few frames. */
const SWIFT = 0.2 * DEG;
/** The skies of the Moon are made ahead when it is so much lower, degrees: also while the Sun is up, for its light comes to
 *  the sky all at once. */
const MOON_COMES = MOON_LOWEST - 4;

/** Whether skies are made before a frame needs them. The checks keep a software GPU from it (checks/browser.mts). */
export const foresees = () => !import.meta.env.DEV || (globalThis as { skiesAhead?: boolean }).skiesAhead !== false;

/** A source as the map has it. */
interface Lamp extends Share {
  /** Whether it adds anything to the sky. */
  on: boolean;
  /** Its true direction. */
  readonly at: Vec3;
  readonly colour: Float32Array;
}
const lamp = (): Lamp => ({
  on: false,
  at: [0, 0, 1],
  slices: new Uint32Array(4),
  shares: new Float32Array(4),
  colour: new Float32Array(16),
});

/** A source as WGSL Source: direction, angular radius, 16 bands of irradiance. */
export function writeSource(w: StructWriter, s: Source) {
  return w.vec3(s.direction).float(s.angularRadius).s16(s.irradiance);
}

/** The quarters of the table that hold the texels of these tiles, and always the whole sky. */
function quartersOf(tiles: Uint32Array, count: number) {
  let last = 0;
  for (let i = 0; i < count; i++) last = Math.max(last, tiles[i]!);
  return Math.max(QUARTERS / 2, Math.floor((last * QUARTERS) / TILE_COUNT) + 1);
}

export class SkyMap {
  readonly texture: GPUTexture;
  /** The skies that it is mixed from: of the air on screen, as it is looked through. */
  table?: SkyTable;
  private readonly sources: GPUBuffer;
  private readonly tiles: GPUBuffer;
  private readonly skies: GPUBuffer;
  /** Of the table. */
  private group!: GPUBindGroup;
  private readonly writer = new StructWriter(240);
  private readonly coverage = new SkyCoverage();
  /** The tiles the view intersects, and the quarters of the table that they are in. */
  private readonly visible = new Uint32Array(TILE_COUNT);
  private visibleCount = 0;
  quarters = QUARTERS / 2;
  /** For each tile whether behindGround() holds: 0 not asked yet, 1 yes, 2 no. A view that turns asks the same of it again. */
  private readonly hidden = new Uint8Array(TILE_COUNT);
  private readonly hiddenFor = { ground: undefined as Ground | undefined, pixelAngle: NaN, horizonSin: NaN };
  /** What the map on screen is lit by. */
  private readonly sun = lamp();
  private readonly moon = lamp();
  private moonY = NaN;
  /** The quarters of the skies mixed for it; 0 before the first map. */
  private mixed = 0;
  private dirty = true;
  /** Slices further apart stand in for those that it should be mixed from. */
  private stands = false;
  /** What the table was said to have may be lost. */
  private forgotten = false;
  /** Where the sources stand and go: the Sun, and the Moon as soon as it matters. */
  private readonly sunNear: Near = { elevation: -Infinity, way: 0 };
  private readonly moonNear: Near = { elevation: -Infinity, way: 0 };
  private readonly both = [this.sunNear, this.moonNear] as const;
  private readonly alone = [this.sunNear] as const;
  /** The pieces of skies that the last frame had to make itself. */
  made = 0;
  /** Whether a source rises or sets so fast that a slice lasts a few frames only. */
  swift = false;
  /** Whether the last frame had the light of a new instant. */
  private relit = false;
  /** Grows with the light of every new instant. */
  version = 0;

  constructor(
    private readonly device: GPUDevice,
    readonly p: Pipelines,
  ) {
    const T = GPUTextureUsage,
      B = GPUBufferUsage;
    this.texture = device.createTexture({
      label: 'sky map',
      size: [...SKY_SIZE],
      format: 'rgba32float',
      usage: T.TEXTURE_BINDING | T.STORAGE_BINDING | T.COPY_SRC,
    });
    this.sources = uniformBuffer(device, 'sources', this.writer.bytes);
    this.tiles = device.createBuffer({
      label: 'sky tiles',
      size: this.coverage.work.byteLength,
      usage: B.STORAGE | B.COPY_DST,
    });
    this.skies = device.createBuffer({ label: 'mixed skies', size: MIXED_BYTES, usage: B.STORAGE });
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
    encoder.copyTextureToBuffer({ texture: this.texture, origin: [x, y] }, { buffer }, [1, 1]);
    this.device.queue.submit([encoder.finish()]);
    try {
      await buffer.mapAsync(GPUMapMode.READ);
      return new Float32Array(buffer.getMappedRange())[1]!;
    } finally {
      buffer.destroy();
    }
  }
  /** What the map is made of has changed: it is made again before the next frame reads it. */
  invalidate() {
    this.dirty = true;
  }
  /** Other air: the table goes with the tables of the old. */
  renew() {
    this.table = undefined;
    this.mixed = 0;
    this.dirty = true;
  }
  /** A frame was lost, and with it perhaps some of the table. The map itself is for invalidate(). */
  forget() {
    this.forgotten = true;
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
    this.quarters = quartersOf(visible, n);
  }

  /** Fills these tiles of the map, if there is one (the checks read directions outside the view). */
  fillLive(encoder: GPUCommandEncoder, tiles: Uint32Array<ArrayBuffer>) {
    if (!this.mixed) return;
    const quarters = quartersOf(tiles, tiles.length);
    if (quarters > this.mixed) {
      this.ask(quarters);
      this.table!.make(encoder);
      this.mix(encoder, quarters);
    }
    this.fill(encoder, tiles, tiles.length);
  }

  private fill(encoder: GPUCommandEncoder, tiles: Uint32Array, count: number, timer?: GpuTimer) {
    const n = this.coverage.collect(tiles, count);
    if (!n) return;
    this.device.queue.writeBuffer(this.tiles, 0, this.coverage.work, 0, n);
    dispatch(encoder, this.p.skyMap, n, 1, this.group, undefined, timer?.pass(this.p.skyMap.label));
  }

  /** Asks the table for what the light of the map is mixed of. */
  private ask(quarters: number) {
    const { sun, moon } = this;
    for (let k = 0; k < 4; k++) {
      if (sun.on) this.table!.ask(sun.slices[k]!, quarters);
      if (moon.on) this.table!.ask(moon.slices[k]!, quarters);
    }
  }
  /** How many pieces of that are missing. What both sources need is counted for each. */
  private lacks(quarters: number) {
    const { sun, moon, table } = this;
    return (sun.on ? table!.lacks(sun, quarters) : 0) + (moon.on ? table!.lacks(moon, quarters) : 0);
  }
  private mix(encoder: GPUCommandEncoder, quarters: number, timer?: GpuTimer) {
    dispatch(
      encoder,
      this.p.mixSkies,
      QUARTER_GROUPS,
      quarters,
      this.group,
      undefined,
      timer?.pass(this.p.mixSkies.label),
    );
    this.mixed = quarters;
  }

  /** Whether the sources are where the map has them, but for less than a step. Where one adds nothing it does not matter. */
  private follows(l: LightingState, sunUp: boolean) {
    const { sun, moon } = this,
      sunElevation = elevationTo(l.sun.direction),
      moonElevation = elevationTo(l.moonlight);
    const sunOn = sunElevation > SLICES[0]! * DEG,
      moonOn = !sunUp && moonElevation > MOON_LOWEST * DEG;
    if (sunOn !== sun.on || moonOn !== moon.on) return false;
    if (sunOn && angle(sun.at, l.sun.direction) > SUN_STEP) return false;
    return (
      !moonOn ||
      (angle(moon.at, l.moonlight) <= MOON_STEP && Math.abs(l.moon.irradiance[6]! / this.moonY - 1) <= MOONLIGHT_STEP)
    );
  }

  /** Writes a source as Lit in skymap.wgsl. */
  private light(
    to: Lamp,
    source: Source,
    at: Vec3,
    lit: boolean,
    lowest: number,
    air: Atmosphere,
    refraction: boolean,
    step: number,
  ) {
    const elevation = elevationTo(at),
      w = this.writer;
    copyInto(to.at, at);
    to.on = shareInto(to, lit ? elevation : -Infinity, lowest, step);
    relightInto(to.colour, 0, source.irradiance);
    // Where it is seen. Under the horizon it stays as much higher than it is as on it, so that nothing jumps when it sets.
    const table = air.refraction,
      seen = refraction && table ? table.apparentOf(elevation) : elevation,
      apparent = Number.isFinite(seen) ? seen : elevation + air.state.maxBending,
      azimuth = Math.atan2(at[0], at[1]);
    for (let k = 0; k < 4; k++) w.uint(to.slices[k]!);
    for (let k = 0; k < 4; k++) w.float(to.shares[k]!);
    w.s16(to.colour);
    w.float(Math.sin(azimuth) * Math.cos(apparent))
      .float(Math.cos(azimuth) * Math.cos(apparent))
      .float(Math.sin(apparent))
      .float(azimuth);
  }

  /** Writes both sources, by slices `step` apart, and tells how many pieces of these are missing. */
  private lights(l: LightingState, sunUp: boolean, air: Atmosphere, refraction: boolean, step: number) {
    this.writer.reset();
    this.light(this.sun, l.sun, l.sun.direction, true, SLICES[0]!, air, refraction, step);
    this.light(this.moon, l.moon, l.moonlight, !sunUp, MOON_LOWEST, air, refraction, step);
    this.writer.float(air.aerosolG).float(0).float(0).float(0);
    return this.lacks(this.quarters);
  }

  /** The table of the air on screen, as it is looked through. */
  private through(atmosphere: Atmosphere, refraction: boolean) {
    const table = atmosphere.skies(refraction, this.p);
    if (table !== this.table) {
      // Looked through otherwise, or of other air.
      this.table = table;
      this.group = bindGroup(this.device, 'sky out', this.p.skyLayout, [
        this.sources,
        table.slices,
        table.night,
        this.skies,
        this.texture.createView(),
        this.tiles,
      ]);
      this.dirty = true;
    }
    if (this.forgotten) table.start();
    this.forgotten = false;
    return table;
  }

  /**
   * Brings the map to the sources of `l`. Every new instant costs the same little: the skies of the table around the
   * height of each source are mixed and laid out again. Only what the table does not have yet takes longer, once for each
   * place, and only as long as `spare` pieces of it take, once there is something to stand in for the rest.
   * `uncovered`: setVisible was called, which can add tiles. `refraction`: as the option of the view.
   */
  update(
    encoder: GPUCommandEncoder,
    atmosphere: Atmosphere,
    l: LightingState,
    sunUp: boolean,
    refraction: boolean,
    uncovered: boolean,
    timer?: GpuTimer,
    spare = Infinity,
  ) {
    const table = this.through(atmosphere, refraction),
      { quarters } = this,
      relit = this.dirty || this.stands || !this.follows(l, sunUp);
    this.relit = relit;
    this.swift = Math.max(goes(this.sunNear, l.sun.direction), goes(this.moonNear, l.moonlight)) > SWIFT;
    if (relit) {
      const lacks = this.lights(l, sunUp, atmosphere, refraction, 1),
        late = lacks > spare;
      this.stands = late && this.lights(l, sunUp, atmosphere, refraction, STAND_IN) < lacks;
      if (late && !this.stands) this.lights(l, sunUp, atmosphere, refraction, 1);
      this.moonY = l.moon.irradiance[6]!;
      this.device.queue.writeBuffer(this.sources, 0, this.writer.end());
      this.coverage.reset();
      this.dirty = false;
      this.version++;
    }
    const wanted = relit ? quarters : Math.max(quarters, this.mixed),
      mixes = relit || wanted > this.mixed;
    if (mixes) this.ask(wanted);
    this.made = table.make(encoder, timer);
    if (mixes) this.mix(encoder, wanted, timer);
    if (relit || uncovered) this.fill(encoder, this.visible, this.visibleCount, timer);
  }

  /** Whether skies that no frame has needed yet are still to be made. */
  get unfinished() {
    return foresees() && this.table?.whole === false;
  }
  /** Makes up to so many pieces of them, in a submission of its own, and tells how many (SkyTable.ahead). */
  ahead(pieces: number, turns?: number) {
    const { table, device } = this,
      sources = this.moonNear.elevation > MOON_COMES * DEG ? this.both : this.alone,
      // Nobody knows where a hand will throw the time.
      leaps = this.swift || !this.relit;
    if (!table || !this.unfinished || !(pieces >= 1)) return 0;
    if (!table.ahead(sources, pieces, this.quarters, turns, leaps)) return 0;
    const encoder = device.createCommandEncoder({ label: 'skies ahead' }),
      count = table.make(encoder);
    device.queue.submit([encoder.finish()]);
    return count;
  }
}

const elevationTo = (d: Vec3) => Math.atan2(d[2], Math.hypot(d[0], d[1]));
/** Moves a source on, and keeps the way that it went last. Returns how far, rad. */
function goes(near: Near, to: Vec3) {
  const elevation = elevationTo(to),
    by = Number.isFinite(near.elevation) ? elevation - near.elevation : 0;
  if (by) near.way = Math.sign(by);
  near.elevation = elevation;
  return Math.abs(by);
}
/** The sources as `near` them at another place, where they stand at `at`. */
export const sourcesAt = (at: readonly Vec3[]): readonly Near[] =>
  at.map(elevationTo).flatMap((elevation, i) => (i && elevation <= MOON_COMES * DEG ? [] : [{ elevation, way: 0 }]));
