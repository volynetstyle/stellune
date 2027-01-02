// The way of a spacecraft for the days around now, in a file small enough for every visitor (spec/satellites.md). It holds the
// pieces of src/astro/orbit.ts. Their nodes are rounded to a metre, a millimetre a second and a millisecond, and kept as the
// differences of differences, which are small numbers for a smooth way.
//
// Nodes that are close together, as around a burn, make the polynomial through them say far more than the rounding was: 0.9 s
// apart they turned a metre into five kilometres. So such nodes are left out, and a piece that is still wrong between its nodes is
// kept to the last bit. Which one that is, its maker finds out by reading the file again (tools/orbits/near.ts).
import { NODE, type OrbitPiece } from './orbit.ts';
import { PackWriter, readPacked } from './packed.ts';

/** What one is counted in, per word of a node [t, x, y, z, vx, vy, vz] in s, km and km/s; and how often differences are taken. */
const UNITS = [1e3, 1e3, 1e3, 1e3, 1e6, 1e6, 1e6],
  ORDERS = [2, 4, 4, 4, 4, 4, 4];

interface Meta {
  readonly frame: 'EME2000';
  /** The times of rounded nodes are counted from here, TT seconds past J2000. */
  readonly base: number;
  readonly pieces: readonly {
    readonly from: number;
    readonly to: number;
    readonly published: number;
    readonly nodes: number;
    /** Kept to the last bit. */
    readonly exact: boolean;
  }[];
}

/** The file, uncompressed. Integers are parted into planes of their first, second, third and fourth bytes, for gzip. */
export function packNear(pieces: readonly (OrbitPiece & { readonly exact: boolean })[]): Uint8Array {
  const base = Math.floor(pieces[0]!.nodes[0]!);
  const words = (exact: boolean) => pieces.filter((p) => p.exact === exact).flatMap((p) => [...p.nodes]);
  const rounded = words(false),
    count = rounded.length / NODE,
    planes = new Uint8Array(4 * rounded.length);
  for (let word = 0; word < NODE; word++) {
    const values = Int32Array.from({ length: count }, (_, i) =>
      Math.round((rounded[i * NODE + word]! - (word ? 0 : base)) * UNITS[word]!),
    );
    for (let order = 0; order < ORDERS[word]!; order++)
      for (let i = count - 1; i > 0; i--) values[i] = values[i]! - values[i - 1]!;
    for (let plane = 0; plane < 4; plane++)
      for (let i = 0; i < count; i++) planes[plane * rounded.length + word * count + i] = values[i]! >> (8 * plane);
  }
  const meta: Meta = {
    frame: 'EME2000',
    base,
    pieces: pieces.map(({ from, to, published, nodes, exact }) => ({
      from,
      to,
      published,
      nodes: nodes.length / NODE,
      exact,
    })),
  };
  return new PackWriter(meta).column('planes', 'u8', planes).column('exact', 'f64', words(true)).bytes();
}

/** What packNear has written. */
export function readNear(buffer: ArrayBuffer): OrbitPiece[] {
  const packed = readPacked<Meta>(buffer),
    { meta } = packed;
  if (meta.frame !== 'EME2000') throw new RangeError('The way is on other axes');
  const planes = packed.column('planes', 'u8'),
    exact = packed.column('exact', 'f64'),
    length = planes.length / 4,
    count = length / NODE,
    rounded = new Float64Array(length);
  for (let word = 0; word < NODE; word++) {
    const values = new Int32Array(count);
    for (let plane = 0; plane < 4; plane++)
      for (let i = 0; i < count; i++) values[i]! |= planes[plane * length + word * count + i]! << (8 * plane);
    for (let order = 0; order < ORDERS[word]!; order++)
      for (let i = 1; i < count; i++) values[i]! += values[i - 1]!;
    for (let i = 0; i < count; i++) rounded[i * NODE + word] = (word ? 0 : meta.base) + values[i]! / UNITS[word]!;
  }
  let at = 0,
    atExact = 0;
  return meta.pieces.map((piece) => {
    const words = piece.nodes * NODE,
      nodes = piece.exact ? exact.slice(atExact, (atExact += words)) : rounded.slice(at, (at += words));
    // The first and the last node are rounded as well, and a piece holds for no more than they reach.
    return {
      from: Math.max(piece.from, nodes[0]!),
      to: Math.min(piece.to, nodes[words - NODE]!),
      published: piece.published,
      nodes,
    };
  });
}
