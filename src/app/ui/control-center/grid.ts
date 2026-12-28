// The grid of the control centre: where each tile stands, how many columns a width has room for, and which size of a
// tile a hand means. Lengths are in the units of the design; the stage is scaled as a whole (Fit.scale).

/** Columns and rows. No tile is wider than the narrowest grid, four columns. */
export type Size = readonly [columns: number, rows: number];
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Slot extends Box {
  /** The cells it covers, by names that do not depend on the number of columns. */
  cells: number[];
}
export interface Fit {
  columns: number;
  scale: number;
}

export const CELL = 101;
export const PITCH = 113;
/** The fewest columns: below their width the grid gets smaller, not narrower. */
export const COLUMNS = 4;
/** More columns than any grid has. */
const ROW = 64;

export const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const span = (n: number) => n * PITCH - (PITCH - CELL);
export const radius = (w: number, h: number) =>
  mix(CELL / 2, 47, clamp((Math.max(w, h) - CELL) / 60)) * Math.min(1, w / CELL, h / CELL);

/** The columns a width has room for, an even number, so that tiles of two leave no holes at the edge. */
export function fit(width: number, most = 8): Fit {
  const room = Math.floor((width + PITCH - CELL) / PITCH);
  const columns = clamp(room - (room % 2), COLUMNS, Math.max(COLUMNS, most - (most % 2)));
  return { columns, scale: Math.min(1, width / span(columns)) };
}

/** The first free place for each, in order. */
export function pack<T extends { size: Size }>(tiles: readonly T[], columns: number): Map<T, Slot> {
  const taken = new Set<number>(),
    out = new Map<T, Slot>();
  for (const tile of tiles) {
    const w = Math.min(tile.size[0], columns),
      h = tile.size[1];
    for (let at = 0; !out.has(tile); at++) {
      const q = at % columns,
        r = (at - q) / columns;
      if (q + w > columns) continue;
      const cells: number[] = [];
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) cells.push((r + j) * ROW + q + i);
      if (cells.some((cell) => taken.has(cell))) continue;
      for (const cell of cells) taken.add(cell);
      out.set(tile, { x: q * PITCH, y: r * PITCH, w: span(w), h: span(h), cells });
    }
  }
  return out;
}

/** What a hand can do to a tile: from its smallest to its largest size, and a little beyond, ever harder. */
export class Reach {
  private readonly lo: Size;
  private readonly hi: Size;
  constructor(private readonly sizes: readonly Size[]) {
    const ws = sizes.map((s) => span(s[0])),
      hs = sizes.map((s) => span(s[1]));
    this.lo = [Math.min(...ws), Math.min(...hs)];
    this.hi = [Math.max(...ws), Math.max(...hs)];
  }
  private soft(v: number, axis: 0 | 1) {
    const lo = this.lo[axis],
      hi = this.hi[axis];
    const at = v < lo ? lo - (lo - v) * 0.12 : v > hi ? hi + (v - hi) * 0.12 : v;
    return clamp(at, lo - 14, hi + 14);
  }
  width = (w: number) => this.soft(w, 0);
  height = (h: number) => this.soft(h, 1);
  /** The size nearest to where the hand is. The present one holds on a little, or two would flicker at the middle. */
  nearest(w: number, h: number, present: Size): Size {
    const { lo, hi } = this;
    const far = (s: Size) =>
      Math.hypot((span(s[0]) - w) / (hi[0] - lo[0] || CELL), (span(s[1]) - h) / (hi[1] - lo[1] || 4 * CELL)) -
      (s === present ? 0.06 : 0);
    return this.sizes.reduce((a, b) => (far(b) < far(a) ? b : a), present);
  }
}
