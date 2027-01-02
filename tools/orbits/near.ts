// The file of the days around now (src/astro/nearWay.ts): which nodes it needs, and how far it is from what NASA has published.
import { NODE, clipPiece, Orbit, type OrbitPiece } from '../../src/astro/orbit.ts';
import { packNear, readNear } from '../../src/astro/nearWay.ts';
import type { Vec3 } from '../../src/astro/vec.ts';

/** A rounded piece may be found this far from the exact one, km, at any of the times that farthestApart() looks at: 2.5″ for a
 *  station overhead. The forecast itself errs by 2.5 km within two days. */
export const TOLERANCE_KM = 0.005;
/** Nodes of a rounded piece are at least so far apart, s. */
const APART = 60;

const buffer = (bytes: Uint8Array) => new Uint8Array(bytes).buffer;

function thinned(piece: OrbitPiece): OrbitPiece {
  const { nodes } = piece,
    end = nodes.length - NODE,
    kept = [0];
  for (let i = NODE; i < end; i += NODE)
    if (nodes[i]! - nodes[kept.at(-1)!]! >= APART && nodes[end]! - nodes[i]! >= APART) kept.push(i);
  kept.push(end);
  return { ...piece, nodes: Float64Array.from(kept.flatMap((i) => [...nodes.subarray(i, i + NODE)])) };
}

/** The greatest distance found between two ways, km, at the nodes of the first and at five times between each two of them. It is
 *  measured and no bound: between those times it may be a little more. Infinity where the second one is not known, but for a
 *  millisecond at the ends of a piece. */
export function farthestApart(pieces: readonly OrbitPiece[], other: Orbit): number {
  const a: Vec3 = [0, 0, 0],
    b: Vec3 = [0, 0, 0];
  let worst = 0;
  for (const piece of pieces) {
    const own = new Orbit([piece]),
      { from, to, nodes } = piece;
    for (let i = 0; i + NODE < nodes.length; i += NODE)
      for (const share of [0, 0.13, 0.31, 0.5, 0.69, 0.87]) {
        const t = nodes[i]! + share * (nodes[i + NODE]! - nodes[i]!);
        if (t < from + 1e-3 || t > to - 1e-3) continue;
        own.stateInto(t, a);
        if (!other.stateInto(t, b)) return Infinity;
        worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
      }
  }
  return worst;
}

/** The file of a way between two times, TT seconds past J2000. Each piece is rounded if that holds, and exact if not. */
export function nearOf(way: readonly OrbitPiece[], from: number, to: number) {
  const pieces = way.flatMap((piece) => clipPiece(piece, from, to) ?? []);
  if (!pieces.length) throw new Error('Nothing is known of these days');
  const chosen = pieces.map((piece) => {
    const rounded = { ...thinned(piece), exact: false },
      off = farthestApart([piece], new Orbit(readNear(buffer(packNear([rounded])))));
    return off <= TOLERANCE_KM ? rounded : { ...piece, exact: true };
  });
  const bytes = packNear(chosen),
    off = farthestApart(pieces, new Orbit(readNear(buffer(bytes))));
  if (!(off <= TOLERANCE_KM)) throw new Error(`The file is ${(off * 1000).toFixed(1)} m off`);
  return { bytes, off, pieces, exact: chosen.filter((p) => p.exact).length };
}
