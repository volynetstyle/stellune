// The way of a spacecraft as those who fly it publish it: its state at nodes some minutes apart. Between them runs the one
// polynomial that has the positions and the velocities of the nearest four, and nothing is known of any force.
//
// A way is made of pieces. A new one begins where an engine is lit or cut off, and where a newer publication takes over, so no
// polynomial ever goes across either. Where no piece holds, the place of the spacecraft is not known, and nobody guesses it.
//
// Format "SORB" v1, little endian (tools/build-orbits.mts writes it):
//   u32 magic 'SORB', u32 version, u32 pieces, u32 pad
//   pieces × { f64 from, f64 to, f64 published, u32 nodes, u32 pad }   (32 bytes)
//   f64 words: for each piece its nodes of [t, x, y, z, vx, vy, vz]
// Times are TT seconds past J2000, places km and velocities km/s on the axes of the publication, its numbers bit for bit.
import type { Vec3 } from './vec.ts';

/** Words of a node. */
export const NODE = 7;
/** Nodes that a polynomial goes through with their velocities: it is of the seventh degree. */
export const STENCIL = 4;

const MAGIC = 0x42524f53,
  VERSION = 1,
  HEADER = 16,
  PIECE = 32;

export interface OrbitPiece {
  /** What it holds for. */
  readonly from: number;
  readonly to: number;
  /** When it was published: what is long after that is a forecast, and the longer the worse. */
  readonly published: number;
  /** The nodes one after another. They may begin before `from` and end after `to`. */
  readonly nodes: Float64Array;
}

/** The index of the last of `count` ascending values that is not above x, or −1. */
function lastBelow(count: number, value: (i: number) => number, x: number) {
  let low = 0,
    high = count;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (value(middle) <= x) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

const ORDER = 2 * STENCIL;
const z = new Float64Array(ORDER),
  c = new Float64Array(ORDER);

/** The Hermite polynomial through `count` nodes from the word `base` on, at t: Newton's form, with every node taken twice. */
function hermite(w: Float64Array, base: number, count: number, t: number, position: Vec3, velocity?: Vec3) {
  const n = 2 * count;
  for (let i = 0; i < n; i++) z[i] = w[base + (i >> 1) * NODE]! - t;
  for (let axis = 0; axis < 3; axis++) {
    for (let i = 0; i < n; i++) c[i] = w[base + (i >> 1) * NODE + 1 + axis]!;
    for (let k = n - 1; k > 0; k--)
      c[k] = k & 1 ? w[base + (k >> 1) * NODE + 4 + axis]! : (c[k]! - c[k - 1]!) / (z[k]! - z[k - 1]!);
    for (let order = 2; order < n; order++)
      for (let k = n - 1; k >= order; k--) c[k] = (c[k]! - c[k - 1]!) / (z[k]! - z[k - order]!);
    let p = c[n - 1]!,
      v = 0;
    for (let k = n - 2; k >= 0; k--) {
      v = p - v * z[k]!;
      p = c[k]! - p * z[k]!;
    }
    position[axis] = p;
    if (velocity) velocity[axis] = v;
  }
}

export class Orbit {
  /** In the order of time. No two hold for the same. */
  readonly pieces: readonly OrbitPiece[];
  /** No node has it faster, km/s, or farther from the centre of the Earth, km. */
  readonly fastest: number;
  readonly farthest: number;

  constructor(pieces: readonly OrbitPiece[]) {
    this.pieces = [...pieces].sort((a, b) => a.from - b.from);
    let fastest = 0,
      farthest = 0,
      last = -Infinity;
    for (const { from, to, nodes } of this.pieces) {
      if (!(from >= last && to > from && nodes[0]! <= from && nodes[nodes.length - NODE]! >= to))
        throw new RangeError('Pieces of an orbit overlap, or hold for what their nodes do not reach');
      last = to;
      for (let i = 0; i < nodes.length; i += NODE) {
        farthest = Math.max(farthest, Math.hypot(nodes[i + 1]!, nodes[i + 2]!, nodes[i + 3]!));
        fastest = Math.max(fastest, Math.hypot(nodes[i + 4]!, nodes[i + 5]!, nodes[i + 6]!));
      }
    }
    this.fastest = fastest;
    this.farthest = farthest;
  }

  /** The state at a time, TT seconds past J2000, and the piece that it is from; undefined where none holds. */
  stateInto(tt: number, position: Vec3, velocity?: Vec3): OrbitPiece | undefined {
    const { pieces } = this;
    const piece = pieces[lastBelow(pieces.length, (i) => pieces[i]!.from, tt)];
    if (!piece || !(tt <= piece.to)) return undefined;
    const { nodes } = piece,
      count = nodes.length / NODE,
      before = lastBelow(count, (i) => nodes[i * NODE]!, tt);
    const first = Math.max(0, Math.min(before - STENCIL / 2 + 1, count - STENCIL));
    hermite(nodes, first * NODE, Math.min(STENCIL, count), tt, position, velocity);
    return piece;
  }
}

/** A piece for a part of what it holds for, with no more nodes than that needs: the polynomials stay what they were. */
export function clipPiece(piece: OrbitPiece, from: number, to: number): OrbitPiece | undefined {
  from = Math.max(from, piece.from);
  to = Math.min(to, piece.to);
  if (!(to > from)) return undefined;
  const { nodes } = piece,
    count = nodes.length / NODE,
    at = (i: number) => nodes[i * NODE]!;
  const first = Math.max(0, lastBelow(count, at, from) - STENCIL + 1),
    last = Math.min(count - 1, lastBelow(count, at, to) + STENCIL);
  return { from, to, published: piece.published, nodes: nodes.slice(first * NODE, (last + 1) * NODE) };
}

export function packOrbit(pieces: readonly OrbitPiece[]): ArrayBuffer {
  const words = pieces.reduce((n, p) => n + p.nodes.length, 0),
    start = HEADER + pieces.length * PIECE,
    buffer = new ArrayBuffer(start + words * 8),
    view = new DataView(buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, VERSION, true);
  view.setUint32(8, pieces.length, true);
  let offset = start;
  pieces.forEach(({ from, to, published, nodes }, i) => {
    const o = HEADER + i * PIECE;
    view.setFloat64(o, from, true);
    view.setFloat64(o + 8, to, true);
    view.setFloat64(o + 16, published, true);
    view.setUint32(o + 24, nodes.length / NODE, true);
    new Float64Array(buffer, offset, nodes.length).set(nodes);
    offset += nodes.length * 8;
  });
  return buffer;
}

/** What packOrbit has written. */
export function readOrbit(buffer: ArrayBuffer): OrbitPiece[] {
  const view = new DataView(buffer);
  if (buffer.byteLength < HEADER || view.getUint32(0, true) !== MAGIC || view.getUint32(4, true) !== VERSION)
    throw new RangeError('Not a SORB v1 file');
  const count = view.getUint32(8, true);
  let offset = HEADER + count * PIECE;
  return Array.from({ length: count }, (_, i): OrbitPiece => {
    const o = HEADER + i * PIECE,
      length = view.getUint32(o + 24, true) * NODE,
      nodes = new Float64Array(buffer, offset, length);
    offset += length * 8;
    return {
      from: view.getFloat64(o, true),
      to: view.getFloat64(o + 8, true),
      published: view.getFloat64(o + 16, true),
      nodes,
    };
  });
}

/** The files of an orbit, a week each, as tools/build-orbits.mts leaves them. A file never changes: another content has
 *  another name, and only the manifest says which are the present ones. */
export interface OrbitManifest {
  readonly object: { readonly name: string; readonly norad: number; readonly cospar: string };
  readonly source: string;
  readonly frame: 'EME2000';
  /** When the newest publication among them was made, UTC, and from when on it holds, TT seconds past J2000. */
  readonly published: string;
  readonly since: number;
  readonly chunks: readonly {
    readonly file: string;
    readonly start: number;
    readonly end: number;
    readonly bytes: number;
    readonly sha256: string;
  }[];
}
