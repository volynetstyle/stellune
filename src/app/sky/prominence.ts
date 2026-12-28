// Which stars are worth a name in a view this wide. A name fills the space around its star, so a star has one when none
// brighter is nearer to it than the names of this view should be apart, as a map names the highest peak around. That
// depends on the sky and the zoom alone: turning the view changes no choice, and going closer only adds names.
import type { Vec3 } from '../../astro/vec.ts';

/** The distance over which a star is the brightest, CSS pixels: one name for the area of a circle of this radius. */
const APART = 88;
/** The most names that a large screen gets by that. */
const MOST = 36;
/** The fields, vertical, between which the names come in: at the wider one only the brightest stars have one. */
const WIDE = Math.PI / 3,
  CLOSE = (40 * Math.PI) / 180;
/** The furthest that a star is the brightest within, radians: a view that asks for more has names for the brightest alone. */
export const FURTHEST = Math.PI / 15;
/** The cells of a cube around the sphere, a side: each at least as wide as that, so that the neighbours of a cell hold all
 *  there is so near. */
const SIDE = Math.floor(2 / (2 * Math.sin(FURTHEST / 2)));
/** Stars taken in at a time, so that no frame waits for all of them. */
const PART = 1024;

/** How far a star has to be from any brighter one, radians; Infinity where only the brightest have a name. `pixel`: the
 *  angle of a CSS pixel. */
export function apart(fov: number, width: number, height: number, pixel: number) {
  const part = Math.log(WIDE / fov) / Math.log(WIDE / CLOSE);
  if (part <= 0) return Infinity;
  const distance = (Math.max(APART, Math.sqrt((width * height) / (Math.PI * MOST))) * pixel) / Math.min(1, part);
  return distance > FURTHEST ? Infinity : distance;
}
/** The cell of a coordinate, −1…1. */
const cellOf = (x: number) => Math.min(SIDE - 1, Math.floor(((x + 1) / 2) * SIDE));

/** The stars with a name, and for each the cosine of its distance from the nearest brighter one. */
export class Prominence {
  private readonly u: Float64Array;
  private readonly v: Float64Array;
  /** −1: none brighter is known within FURTHEST. */
  private readonly nearest: Float64Array;
  /** Rows whose star is known, all of them and by their cells, and those that wait for it. */
  private readonly known: number[] = [];
  private readonly cells: (number[] | undefined)[] = new Array<number[] | undefined>(SIDE ** 3);
  private waiting: number[];
  private revision = -1;
  private begun = false;

  /** `read` puts a star's J2000 direction into `out` and returns its V, or undefined while the star is not here. */
  constructor(
    count: number,
    private readonly read: (row: number, out: Vec3) => number | undefined,
  ) {
    this.u = new Float64Array(3 * count);
    this.v = new Float64Array(count);
    this.nearest = new Float64Array(count).fill(-1);
    this.waiting = Array.from({ length: count }, (_, row) => row);
  }

  private readonly at: Vec3 = [0, 0, 0];
  /** Takes in the next stars that have arrived by `revision`; false while there are more of them. */
  learn(revision: number): boolean {
    if (this.revision === revision) return true;
    const { at, waiting, u, v, nearest } = this;
    let taken = 0,
      kept = 0;
    for (let i = 0; i < waiting.length; i++) {
      const row = waiting[i]!,
        m = taken < PART ? this.read(row, at) : undefined;
      if (m === undefined) {
        waiting[kept++] = row;
        continue;
      }
      taken++;
      u[3 * row] = at[0];
      u[3 * row + 1] = at[1];
      u[3 * row + 2] = at[2];
      v[row] = m;
      nearest[row] = -1;
      this.settle(row);
    }
    waiting.length = kept;
    if (taken === PART) return false;
    this.revision = revision;
    this.begun = true;
    return true;
  }

  /** Compares a star with those around it, and joins them. */
  private settle(row: number) {
    const { u, v, nearest, cells, known } = this,
      x = u[3 * row]!,
      y = u[3 * row + 1]!,
      z = u[3 * row + 2]!,
      m = v[row]!,
      i = cellOf(x),
      j = cellOf(y),
      k = cellOf(z);
    for (let a = Math.max(0, i - 1); a <= Math.min(SIDE - 1, i + 1); a++)
      for (let b = Math.max(0, j - 1); b <= Math.min(SIDE - 1, j + 1); b++)
        for (let c = Math.max(0, k - 1); c <= Math.min(SIDE - 1, k + 1); c++) {
          const cell = cells[(a * SIDE + b) * SIDE + c];
          if (!cell) continue;
          for (let n = 0; n < cell.length; n++) {
            const other = cell[n]!,
              cosine = u[3 * other]! * x + u[3 * other + 1]! * y + u[3 * other + 2]! * z;
            // Of two equally bright ones the first has the name.
            const fainter = v[other]! < m || (v[other] === m && other < row) ? row : other;
            if (cosine > nearest[fainter]!) nearest[fainter] = cosine;
          }
        }
    (cells[(i * SIDE + j) * SIDE + k] ??= []).push(row);
    known.push(row);
  }

  magnitude(row: number) {
    return this.v[row]!;
  }

  /** The rows of the stars within `reach` of a J2000 direction that have none brighter within `distance`, the brightest
   *  first, into `out`; `distance` is that of apart(). None before the first stars are all taken in: some would lose their names again. */
  choose(out: number[], look: Vec3, reach: number, distance: number) {
    out.length = 0;
    if (!this.begun || !(distance <= FURTHEST)) return out;
    const { u, nearest, known } = this,
      limit = Math.cos(distance),
      edge = Math.cos(Math.min(Math.PI, reach));
    for (let k = 0; k < known.length; k++) {
      const row = known[k]!;
      if (nearest[row]! > limit) continue;
      if (u[3 * row]! * look[0] + u[3 * row + 1]! * look[1] + u[3 * row + 2]! * look[2] >= edge) out.push(row);
    }
    return out.sort(this.brighter);
  }
  private readonly brighter = (a: number, b: number) => this.v[a]! - this.v[b]! || a - b;
}
