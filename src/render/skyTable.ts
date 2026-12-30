// The skies of a place, each lit by the Sun at one height (skytable.wgsl). The Sun moves and the sky changes with every
// frame of fast time, but only by its height: all that takes long is computed once for each height of SLICES and stays for
// the place. A frame mixes the four slices around the height of its source. What no frame needs yet is made after the
// frames, in pieces and by when it will be needed (RenderState.prepare).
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
 * The heights of the source, degrees. The cubic goes through the fourth roots of the light, which in twilight change far
 * more evenly than the light. Only while the Sun rises or sets, and the edge of the Earth's shadow comes to the horizon,
 * is a degree too far. All of it is within 0.6 % of the sky of the very height (checks/sky-table.mts). Below −24° nothing
 * is left of the light of the Sun.
 */
export const SLICES: readonly number[] = [
  ...every(2, -24, -18),
  ...every(1, -17, -3),
  ...every(0.5, -2.5, 2),
  ...[3, 4, 6, 8, 10, 13, 17, 21, 26, 32, 38, 45, 54, 65, 77, 90],
];
/** Every second slice, the last among them, makes a sky to stand in for another whose slices are not there yet: within 3.3 %
 *  for 95 % of its directions, and within 6 % for all. */
export const STAND_IN = 2;
/** Azimuths of a slice from the source to opposite it, as COLUMNS in the shaders. */
const COLUMNS = 33;
/** A slice is mixed in quarters, from the zenith to the nadir: the first two are the sky. */
export const QUARTERS = 4;
const TEXELS = COLUMNS * SIGHT_ROWS;
/** The workgroups of a quarter in mixSkies. */
export const QUARTER_GROUPS = TEXELS / QUARTERS / 64;
/** It is made in pieces, three to a quarter and of so many workgroups. A piece is the unit of the work between frames. */
export const PIECES = 3 * QUARTERS;
export const PIECE_GROUPS = QUARTER_GROUPS / 3;
/** The bytes of what mixSkies makes: four times X, Y, Z and V′ for each texel of a slice. */
export const MIXED_BYTES = TEXELS * 64;
/** Bytes of a texel: two times four numbers of 16 bits. */
const TEXEL = 16;
/** The most pieces given to the GPU at once: the slices of both sources, and as many ahead of them. */
const MOST = 2 * 4 * PIECES + 128;
/** So many slices from a source are the four around it, and so many are about to be needed: two more on its way. */
const AROUND = 2,
  SOON = 4;
/** How far ahead() goes: to the slices around the sources, to what may be needed next, to that and a sky for every height,
 *  or to the last. */
export const AT_ONCE = 1,
  NEXT = 2,
  EVERYWHERE = 3,
  ALL = 6;

/** The slices around a height and what each adds to the root of the sky there. */
export interface Share {
  readonly slices: Uint32Array;
  readonly shares: Float32Array;
}
/** The last of the slices, `step` apart, that is not above `e`°, but for the last of all. */
function under(e: number, step = 1) {
  let i = 0,
    j = (SLICES.length - 1) / step;
  while (j - i > 1) {
    const middle = (i + j) >> 1;
    if (SLICES[step * middle]! <= e) i = middle;
    else j = middle;
  }
  return i;
}
/**
 * The share of four slices, `step` apart, in the sky of a source at `elevation`, rad, by the cubic through them. All are 0
 * where it adds nothing: under `lowest` degrees, over the first degree of which its light fades in.
 */
export function shareInto(out: Share, elevation: number, lowest = SLICES[0]!, step = 1): boolean {
  const e = elevation / DEG,
    fade = Math.min(1, e - lowest);
  if (!(fade > 0)) {
    out.shares.fill(0);
    return false;
  }
  const first = Math.min(Math.max(under(e, step) - 1, 0), (SLICES.length - 1) / step - 3),
    root = Math.sqrt(Math.sqrt(fade));
  for (let k = 0; k < 4; k++) {
    const at = SLICES[step * (first + k)]!;
    let share = root;
    for (let m = 0; m < 4; m++)
      if (m !== k) share *= (e - SLICES[step * (first + m)]!) / (at - SLICES[step * (first + m)]!);
    out.slices[k] = step * (first + k);
    out.shares[k] = share;
  }
  return true;
}

/** Where a source stands, rad, and whether it goes up (1), down (−1) or neither (0). */
export interface Near {
  elevation: number;
  way: number;
}
/** How many slices away from a source one is. Those that it leaves behind count twice. */
function away({ elevation, way }: Near, slice: number) {
  const e = elevation / DEG,
    i = under(e),
    ahead = slice - i - (e - SLICES[i]!) / (SLICES[i + 1]! - SLICES[i]!);
  return Math.abs(ahead) * (ahead * way < 0 ? 2 : 1);
}

export class SkyTable {
  readonly slices: GPUBuffer;
  readonly night: GPUBuffer;
  private readonly sight: GPUBuffer;
  private readonly pieces: GPUBuffer;
  private readonly group: GPUBindGroup;
  /** How many pieces of each slice are made. */
  private readonly made = new Uint8Array(SLICES.length);
  /** The pieces that the next make() makes (Piece in skytable.wgsl). */
  private readonly asked = new ArrayBuffer(MOST * 16);
  private readonly words = new Uint32Array(this.asked);
  private readonly numbers = new Float32Array(this.asked);
  private count = 0;
  /** Pieces not made yet. */
  private left = 0;

  /** Of the air whose tables are in `air`. What it needs of the GPU is told to `keep`, which frees it. */
  constructor(
    private readonly device: GPUDevice,
    private readonly p: Pick<Pipelines, 'fillSlice' | 'sliceLayout'>,
    private readonly air: GPUBindGroup,
    private readonly sights: Sights,
    keep: (buffer: GPUBuffer) => GPUBuffer = (buffer) => buffer,
  ) {
    const { STORAGE, COPY_DST, UNIFORM } = GPUBufferUsage;
    const buffer = (label: string, size: number, usage: number) => keep(device.createBuffer({ label, size, usage }));
    this.slices = buffer('skies by the height of the Sun', SLICES.length * TEXELS * TEXEL, STORAGE);
    this.night = buffer('night sky', SIGHT_ROWS * 16, STORAGE | COPY_DST);
    this.sight = buffer('lines of sight', SIGHT_ROWS * (SIGHT_STEPS + 1) * SIGHT_FLOATS * 4, STORAGE | COPY_DST);
    this.pieces = buffer('pieces of skies to make', this.asked.byteLength, STORAGE | COPY_DST);
    const sunlit = buffer('sunlight for the eye', 256, UNIFORM | COPY_DST);
    device.queue.writeBuffer(
      sunlit,
      0,
      Float32Array.from({ length: 64 }, (_, i) => SUNLIT[i % 4]![i >> 2]!),
    );
    this.group = bindGroup(device, 'skies', p.sliceLayout, [this.sight, this.pieces, this.slices, sunlit]);
    this.start();
  }

  /** Nothing is made. Also after a frame was lost, and with it perhaps some of the slices. */
  start() {
    this.device.queue.writeBuffer(this.sight, 0, this.sights.sight);
    this.device.queue.writeBuffer(this.night, 0, this.sights.night.rows);
    this.made.fill(0);
    this.left = SLICES.length * PIECES;
    this.count = 0;
  }

  /** How many pieces are missing of the first `quarters` of the slices that have a share. */
  lacks({ slices }: Share, quarters: number) {
    let lacking = 0;
    for (let k = 0; k < 4; k++) lacking += Math.max(0, (quarters * PIECES) / QUARTERS - this.made[slices[k]!]!);
    return lacking;
  }

  /** The next make() makes what is missing of the first `quarters` of a slice, up to `most` pieces with those asked before. */
  ask(slice: number, quarters: number, most = MOST) {
    const height = SLICES[slice]! * DEG;
    for (
      const end = (quarters * PIECES) / QUARTERS;
      this.made[slice]! < end && this.count < most;
      this.count++, this.left--
    ) {
      const at = 4 * this.count;
      this.words[at] = slice * TEXELS;
      this.words[at + 1] = this.made[slice]!++ * PIECE_GROUPS * 64;
      this.numbers[at + 2] = Math.sin(height);
      this.numbers[at + 3] = Math.cos(height);
    }
  }

  /**
   * Asks for up to `count` pieces that no frame needs yet, the first to be needed first: the sky, or down to `quarters`,
   * of the slices around a source and of those that it is about to come to; the same of every second slice, which can
   * stand in for any other; what is left of the first; the sky of the others; and the rest. Among equals the nearest to a
   * source comes first. `turns`: only the first so many of these. `leaps`: the sources may be anywhere next, and not only
   * further on their way: every second slice comes before those that they are about to come to.
   */
  ahead(sources: readonly Near[], count: number, quarters: number, turns = ALL, leaps = false) {
    const most = Math.min(MOST, this.count + count),
      before = this.count;
    while (this.left && this.count < most) {
      let first = -1,
        least = Infinity;
      for (let slice = 0; slice < SLICES.length; slice++) {
        const made = this.made[slice]!;
        if (made === PIECES) continue;
        let near = Infinity;
        for (const source of sources) near = Math.min(near, away(source, slice));
        const seen = made < (quarters * PIECES) / QUARTERS,
          soon = near <= SOON,
          turn = !seen
            ? soon
              ? 3
              : 5
            : near <= AROUND
              ? 0
              : (leaps ? slice % STAND_IN === 0 : soon)
                ? 1
                : soon || slice % STAND_IN === 0
                  ? 2
                  : 4,
          rank = 1000 * turn + Math.min(near, 999);
        if (turn < turns && rank < least) {
          least = rank;
          first = slice;
        }
      }
      if (first < 0) break;
      this.ask(first, this.made[first]! < (quarters * PIECES) / QUARTERS ? quarters : QUARTERS, most);
    }
    return this.count - before;
  }

  /** Whether nothing is left to make. */
  get whole() {
    return !this.left;
  }

  /** Makes what was asked for, and tells how many pieces that were. */
  make(encoder: GPUCommandEncoder, timer?: GpuTimer) {
    const { count } = this;
    if (!count) return 0;
    this.count = 0;
    this.device.queue.writeBuffer(this.pieces, 0, this.asked, 0, 16 * count);
    dispatch(encoder, this.p.fillSlice, PIECE_GROUPS, count, this.air, this.group, timer?.pass(this.p.fillSlice.label));
    return count;
  }
}
