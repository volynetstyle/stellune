// Convective cells over a surface: a Voronoi pattern in the body's own coordinates, bright in the middle and dark in
// the lanes. The GPU evaluates the same function (surfaceCells in src/render/shaders/surface.wgsl): here it enters the
// integral that keeps a star's flux, so the two must agree.
import type { Vec3 } from '../astro/vec.ts';

/** A field of zero mean and unit rms over a large surface, times `contrast`. It multiplies what the other terms leave. */
export interface Cells {
  /** Cells per radius. */
  readonly frequency: number;
  /** Rms of the relative brightness. */
  readonly contrast: number;
  readonly seed: number;
  /** Days for the pattern to come round. A cell lives about CYCLE_LIVES times shorter. */
  readonly cycle: number;
}

/** Lifetimes of a cell in one cycle: its point goes round two to four times. */
export const CYCLE_LIVES = 12;
/** How far a point strays from the middle of its box, and the width of a lane, in boxes. */
const STRAY = 0.42,
  LANE = 0.42;
/** Spread of brightness between cells, and the dome of one cell. */
const SPREAD = 0.45,
  DOME = 0.6;
/** A second octave of fragments within the cells: its frequency and its share of the rms. */
export const FRAGMENT = 2.7,
  FRAGMENT_SHARE = 0.45;
/** Mean and rms of the raw pattern, measured over many cells (tests/photosphere.test.ts). */
export const CELL_MEAN = 0.4272,
  CELL_RMS = 0.419;
/** The least value of the normalized field, where a lane is darkest. The fragments are bounded by the same number. */
export const CELL_FLOOR = -(CELL_MEAN / CELL_RMS) * (Math.sqrt(1 - FRAGMENT_SHARE ** 2) + FRAGMENT_SHARE);

const UNIT = 2 ** -32;
/** A sine drawn with parabolas, of the turns. */
const wave = (turns: number) => {
  const t = turns - Math.floor(turns) - 0.5;
  return t * (16 * Math.abs(t) - 8);
};
const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** The 27 boxes around a place: itself, then by faces, edges and corners. */
const ORDER = [0, 1, 2, 3].flatMap((far) =>
  Array.from({ length: 27 }, (_, n) => [(n % 3) - 1, (Math.floor(n / 3) % 3) - 1, Math.floor(n / 9) - 1]).filter(
    (o) => o.reduce((s, v) => s + Math.abs(v), 0) === far,
  ),
);

/** One octave before normalization, at q in boxes. pcg3d (Jarzynski & Olano 2020) hashes the box. */
export function rawCells(x: number, y: number, z: number, seed: number, phase: number) {
  // Bend the boxes, so that no lane follows a lattice plane or runs straight.
  const qx = x + 0.17 * Math.sin(2.3 * y + 1.1),
    qy = y + 0.17 * Math.sin(2.3 * z + 2.7),
    qz = z + 0.17 * Math.sin(2.3 * x + 4.1);
  const bx = Math.floor(qx),
    by = Math.floor(qy),
    bz = Math.floor(qz);
  // Least distance along an axis to a point of the box before, of this one, and of the next.
  const away = (o: number, q: number, b: number) => (o ? (o < 0 ? q - b : b + 1 - q) + 0.5 - STRAY : 0);
  let first = 1e9,
    second = 1e9,
    bright = 0;
  // From the middle box outward. One farther than the second nearest point so far changes nothing.
  for (let n = 0; n < 27; n++) {
    const i = ORDER[n]![0]!,
      j = ORDER[n]![1]!,
      k = ORDER[n]![2]!;
    if (away(i, qx, bx) ** 2 + away(j, qy, by) ** 2 + away(k, qz, bz) ** 2 >= second) continue;
    let a = (Math.imul(bx + i + seed, 1664525) + 1013904223) | 0,
      b = (Math.imul(by + j + (seed >>> 11), 1664525) + 1013904223) | 0,
      c = (Math.imul(bz + k + (seed >>> 21), 1664525) + 1013904223) | 0;
    a = (a + Math.imul(b, c)) | 0;
    b = (b + Math.imul(c, a)) | 0;
    c = (c + Math.imul(a, b)) | 0;
    a ^= a >>> 16;
    b ^= b >>> 16;
    c ^= c >>> 16;
    a = (a + Math.imul(b, c)) | 0;
    b = (b + Math.imul(c, a)) | 0;
    c = (c + Math.imul(a, b)) | 0;
    const turns = (2 + ((a >>> 4) % 3)) * phase;
    const dx = bx + i + 0.5 + STRAY * wave((a >>> 0) * UNIT + turns) - qx,
      dy = by + j + 0.5 + STRAY * wave((b >>> 0) * UNIT + turns) - qy,
      dz = bz + k + 0.5 + STRAY * wave((c >>> 0) * UNIT + turns) - qz;
    const d = dx * dx + dy * dy + dz * dz;
    if (d < first) {
      second = first;
      first = d;
      bright = (Math.imul(a ^ b, 747796405) >>> 0) * UNIT;
    } else if (d < second) second = d;
  }
  const near = Math.sqrt(first);
  return smooth((Math.sqrt(second) - near) / LANE) * (1 + SPREAD * (2 * bright - 1) + DOME * (0.5 - near));
}

/** The fraction of the cycle at an instant. */
export const cellPhase = (cells: Cells, days: number) => {
  const t = days / cells.cycle;
  return t - Math.floor(t);
};

/** The relative brightness 1 + contrast × field at m. `fine` adds the fragments. */
export function cellsAt(cells: Cells, m: Vec3, phase: number, fine = true) {
  const f = cells.frequency,
    g = f * FRAGMENT;
  let sum =
    ((rawCells(f * m[0], f * m[1], f * m[2], cells.seed, phase) - CELL_MEAN) / CELL_RMS) *
    Math.sqrt(1 - FRAGMENT_SHARE ** 2);
  if (fine)
    sum +=
      ((rawCells(g * m[0], g * m[1], g * m[2], cells.seed ^ 0x5bd1e995, phase) - CELL_MEAN) / CELL_RMS) *
      FRAGMENT_SHARE;
  return 1 + cells.contrast * sum;
}
