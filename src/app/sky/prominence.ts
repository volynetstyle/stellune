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
/** Stars taken in at a time, so that no frame waits for all of them. */
const PART = 256;

/** How far a star has to be from any brighter one, radians; Infinity where only the brightest have a name. `pixel`: the
 *  angle of a CSS pixel. */
export function apart(fov: number, width: number, height: number, pixel: number) {
  const part = Math.log(WIDE / fov) / Math.log(WIDE / CLOSE);
  if (part <= 0) return Infinity;
  return (Math.max(APART, Math.sqrt((width * height) / (Math.PI * MOST))) * pixel) / Math.min(1, part);
}

/** The stars with a name, and for each the cosine of its distance from the nearest brighter one. */
export class Prominence {
  private readonly u: Float64Array;
  private readonly v: Float64Array;
  /** −1: none brighter is known. */
  private readonly nearest: Float64Array;
  /** Rows whose star is known, and those that wait for it. */
  private readonly known: number[] = [];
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
    const { at, waiting, known, u, v, nearest } = this;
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
      const [x, y, z] = at;
      let most = -1;
      for (let k = 0; k < known.length; k++) {
        const other = known[k]!,
          cosine = u[3 * other]! * x + u[3 * other + 1]! * y + u[3 * other + 2]! * z;
        // Of two equally bright ones the first has the name.
        if (v[other]! < m || (v[other] === m && other < row)) {
          if (cosine > most) most = cosine;
        } else if (cosine > nearest[other]!) nearest[other] = cosine;
      }
      u[3 * row] = x;
      u[3 * row + 1] = y;
      u[3 * row + 2] = z;
      v[row] = m;
      nearest[row] = most;
      known.push(row);
    }
    waiting.length = kept;
    if (taken === PART) return false;
    this.revision = revision;
    this.begun = true;
    return true;
  }

  magnitude(row: number) {
    return this.v[row]!;
  }

  /** The rows of the stars within `reach` of a J2000 direction that have none brighter within `distance`, the brightest
   *  first, into `out`. None before the first stars are all taken in: some would lose their names again. */
  choose(out: number[], look: Vec3, reach: number, distance: number) {
    out.length = 0;
    if (!this.begun || !(distance < Math.PI)) return out;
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
