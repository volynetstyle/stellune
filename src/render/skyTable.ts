// The skies of a place, each lit by the Sun at one height (skytable.wgsl). The Sun moves and the sky changes with every
// frame of fast time, but only by its height: all that takes long is computed once for each height of SLICES, when a frame
// first needs it or ahead of that, and stays for the place. A frame mixes the four slices around the height of its source.
import { SIGHT_FLOATS, SIGHT_ROWS, SIGHT_STEPS } from '../physics/sight.ts';
import { SUNLIT } from '../physics/relight.ts';
import { DEG } from '../astro/vec.ts';
import type { Sights } from './atmosphere.ts';
import { bindGroup } from './gpu.ts';
import { dispatch, type Pipelines } from './pipelines.ts';
import type { GpuTimer } from './timer.ts';

/** Even steps from `from` to `to`, both included. */
const every = (step: number, from: number, to: number) =>
  Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
/**
 * The heights of the source, degrees. In twilight the shadow of the Earth climbs through the air, and half a degree is as
 * far as the cubic between four slices follows it. By day the steps can be wider. All of it is within 0.6 % of the sky of the
 * very height (checks/sky-table.mts). Below −24° nothing is left of the light of the Sun.
 */
export const SLICES: readonly number[] = [
  ...every(1, -24, -20),
  ...every(0.5, -19.5, 3),
  ...every(1, 4, 8),
  ...every(2, 10, 14),
  ...every(4, 18, 30),
  ...every(6, 36, 48),
  ...every(8, 56, 80),
  90,
];
/** Azimuths of a slice from the source to opposite it, as COLUMNS in the shaders. */
const COLUMNS = 33;
/** A slice is made in quarters, from the zenith to the nadir: the first two are the sky. */
export const QUARTERS = 4;
const ROWS = SIGHT_ROWS / QUARTERS,
  TEXELS = COLUMNS * SIGHT_ROWS;
/** The workgroups of a quarter, in fillSlice and in mixSkies. */
export const QUARTER_GROUPS = (COLUMNS * ROWS) / 64;
/** The bytes of what mixSkies makes: four times X, Y, Z and V′ for each texel of a slice. */
export const MIXED_BYTES = TEXELS * 64;
/** Bytes of a texel: two times four half floats. */
const TEXEL = 16;
/** The most quarters that one frame makes: the slices of both sources, and what is made ahead. */
const MOST = 2 * 4 * QUARTERS + 8;

/** By what the light of a slice is multiplied, so that half floats hold it from noon to the last of the twilight. */
const scaleOf = (height: number) => 10 ** (0.42 * Math.max(0, -3 - height)) / 8;

/** The slices around a height and what each adds to the sky there. */
export interface Share {
  readonly slices: Uint32Array;
  readonly shares: Float32Array;
}
/**
 * The share of four slices in the sky of a source at `elevation`, rad, by the cubic through them. All are 0 where it adds
 * nothing: under `lowest` degrees, over the first degree of which it fades in.
 */
export function shareInto(out: Share, elevation: number, lowest = SLICES[0]!): boolean {
  const e = elevation / DEG,
    all = SLICES.length,
    fade = Math.min(1, e - lowest);
  if (!(fade > 0)) {
    out.shares.fill(0);
    return false;
  }
  let i = 0,
    j = all - 1;
  while (j - i > 1) {
    const middle = (i + j) >> 1;
    if (SLICES[middle]! <= e) i = middle;
    else j = middle;
  }
  const first = Math.min(Math.max(i - 1, 0), all - 4);
  for (let k = 0; k < 4; k++) {
    const at = SLICES[first + k]!;
    let share = fade / scaleOf(at);
    for (let m = 0; m < 4; m++) if (m !== k) share *= (e - SLICES[first + m]!) / (at - SLICES[first + m]!);
    out.slices[k] = first + k;
    out.shares[k] = share;
  }
  return true;
}

export class SkyTable {
  readonly slices: GPUBuffer;
  readonly night: GPUBuffer;
  private readonly sight: GPUBuffer;
  private readonly parts: GPUBuffer;
  private readonly group: GPUBindGroup;
  /** How many quarters of each slice are made. */
  private readonly made = new Uint8Array(SLICES.length);
  /** The quarters that the next make() makes (Part in skytable.wgsl). */
  private readonly asked = new ArrayBuffer(MOST * 32);
  private readonly words = new Uint32Array(this.asked);
  private readonly numbers = new Float32Array(this.asked);
  private count = 0;
  /** Quarters not made yet. */
  private left = SLICES.length * QUARTERS;

  constructor(
    private readonly device: GPUDevice,
    private readonly p: Pipelines,
  ) {
    const { STORAGE, COPY_DST, UNIFORM } = GPUBufferUsage;
    const buffer = (label: string, size: number, usage: number) => device.createBuffer({ label, size, usage });
    this.slices = buffer('skies by the height of the Sun', SLICES.length * TEXELS * TEXEL, STORAGE);
    this.night = buffer('night sky', SIGHT_ROWS * 16, STORAGE | COPY_DST);
    this.sight = buffer('lines of sight', SIGHT_ROWS * (SIGHT_STEPS + 1) * SIGHT_FLOATS * 4, STORAGE | COPY_DST);
    this.parts = buffer('quarters of skies to make', this.asked.byteLength, STORAGE | COPY_DST);
    const sunlit = buffer('sunlight for the eye', 256, UNIFORM | COPY_DST);
    device.queue.writeBuffer(
      sunlit,
      0,
      Float32Array.from({ length: 64 }, (_, i) => SUNLIT[i % 4]![i >> 2]!),
    );
    this.group = bindGroup(device, 'skies', p.sliceLayout, [this.sight, this.parts, this.slices, sunlit]);
  }

  /** Other air, or a frame was lost: every slice is made again. */
  start({ sight, night }: Sights) {
    this.device.queue.writeBuffer(this.sight, 0, sight);
    this.device.queue.writeBuffer(this.night, 0, night.rows);
    this.made.fill(0);
    this.left = SLICES.length * QUARTERS;
    this.count = 0;
  }

  /** The next make() makes what is missing of the first `quarters` of a slice. */
  ask(slice: number, quarters: number, most = MOST) {
    for (; this.made[slice]! < quarters && this.count < most; this.count++, this.left--) {
      const quarter = this.made[slice]!++,
        height = SLICES[slice]! * DEG,
        at = 8 * this.count;
      this.words[at] = slice * TEXELS + quarter * ROWS * COLUMNS;
      this.words[at + 1] = quarter * ROWS;
      this.numbers[at + 2] = Math.sin(height);
      this.numbers[at + 3] = Math.cos(height);
      this.numbers[at + 4] = scaleOf(SLICES[slice]!);
    }
  }

  /** Asks for up to `count` quarters that no source is at yet: from the elevation `near` those up or down, the way that the
   *  sign of `toward` tells, then the nearest first; the sky of all slices, and down to `quarters`, before the rest. */
  ahead(near: number, toward: number, count: number, quarters: number) {
    if (!this.left) return;
    const most = Math.min(MOST, this.count + count);
    let middle = 0;
    while (middle < SLICES.length - 1 && SLICES[middle + 1]! * DEG <= near) middle++;
    for (let deep = quarters; ; deep = QUARTERS) {
      for (let slice = middle; toward && slice >= 0 && slice < SLICES.length && this.count < most; slice += toward)
        this.ask(slice, deep, most);
      // One down, one up, two down, and so on.
      for (let i = 0; i < 2 * SLICES.length && this.count < most; i++) {
        const slice = middle + (i & 1 ? 1 : -1) * ((i + 1) >> 1);
        if (slice >= 0 && slice < SLICES.length) this.ask(slice, deep, most);
      }
      if (deep === QUARTERS) return;
    }
  }

  /** Whether nothing is left to make. */
  get whole() {
    return !this.left;
  }

  make(encoder: GPUCommandEncoder, atmosphere: GPUBindGroup, timer?: GpuTimer) {
    if (!this.count) return;
    this.device.queue.writeBuffer(this.parts, 0, this.asked, 0, 32 * this.count);
    dispatch(
      encoder,
      this.p.fillSlice,
      QUARTER_GROUPS,
      this.count,
      atmosphere,
      this.group,
      timer?.pass(this.p.fillSlice.label),
    );
    this.count = 0;
  }
}
