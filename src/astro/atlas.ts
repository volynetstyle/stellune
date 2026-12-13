// The geometry of the atlas layers: spatial indices of the marked objects, constellation figures and boundaries.
// The objects themselves are the registry's (registry.ts).
import { icrs } from './gaia.ts';
import { pixelOf } from './healpix.ts';
import type { Layer, SkyObject } from './objects.ts';
import { DEG, dot, cross, scale, add, unit, type Vec3 } from './vec.ts';

export type Point = [number, number];
/** [IAU abbreviation, name, label RA°, label Dec°, boundary, figure polylines] (tools/build-atlas.mts). */
export type Figure = [string, string, number, number, Point[], Point[][]];
export const vector = ([a, d]: Point) => icrs(a * DEG, d * DEG);

/** The outline of an elliptical extent (axes in arcminutes, position angle east of north). */
export function footprint(u: Vec3, major: number, minor: number, pa: number) {
  const ra = Math.atan2(u[1], u[0]),
    dec = Math.asin(u[2]);
  const north: Vec3 = [-Math.sin(dec) * Math.cos(ra), -Math.sin(dec) * Math.sin(ra), Math.cos(dec)],
    east: Vec3 = [-Math.sin(ra), Math.cos(ra), 0];
  const angle = pa * DEG;
  return Array.from({ length: 49 }, (_, i) => {
    const t = (Math.PI * i) / 24,
      x = Math.tan((major * DEG) / 120) * Math.cos(t),
      y = Math.tan((minor * DEG) / 120) * Math.sin(t);
    return unit(
      add(
        u,
        add(
          scale(north, x * Math.cos(angle) - y * Math.sin(angle)),
          scale(east, x * Math.sin(angle) + y * Math.cos(angle)),
        ),
      ),
    );
  });
}

/** The constellation whose boundary contains the ICRS direction p. */
export function constellation(figures: Figure[], p: Vec3) {
  // Winding in the local tangent plane handles the poles, the RA seam and
  // Serpens' two disconnected components. Exclude the antipodal winding.
  for (const [, name, ra, dec, ring] of figures) {
    if (dot(vector([ra, dec]), p) < 0.4) continue;
    let a = vector(ring[ring.length - 1]!),
      winding = 0;
    for (const xy of ring) {
      const b = vector(xy);
      winding += Math.atan2(dot(p, cross(a, b)), dot(a, b) - dot(a, p) * dot(b, p));
      a = b;
    }
    if (Math.abs(winding) > Math.PI) return name;
  }
}

export interface Segment {
  a: Vec3;
  b: Vec3;
  figure: string;
}
export interface Bucket<T> {
  center: Vec3;
  items: T[];
}
/** HEALPix order of the layer buckets: pixels about 7° across. */
const ORDER = 3;
export class LayerIndex<T> {
  readonly buckets = new Map<number, Bucket<T>>();
  readonly list: Bucket<T>[] = [];
  private readonly members = new Set<T>();
  insert(p: Vec3, item: T) {
    if (this.members.has(item)) return;
    this.members.add(item);
    const id = pixelOf(ORDER, p);
    let bucket = this.buckets.get(id);
    if (!bucket) {
      this.buckets.set(id, (bucket = { center: p, items: [] }));
      this.list.push(bucket);
    }
    bucket.items.push(item);
  }
}

export class Atlas {
  readonly points: Record<Exclude<Layer, 'lines' | 'bounds'>, LayerIndex<SkyObject>> = {
    deep: new LayerIndex(),
    hosts: new LayerIndex(),
    figures: new LayerIndex(),
  };
  readonly lines = new LayerIndex<Segment>();
  readonly bounds = new LayerIndex<Segment>();
  figures: Figure[] = [];

  /** Marks an object with a fixed position in a point layer. */
  mark(layer: keyof Atlas['points'], o: SkyObject) {
    if (o.position.kind !== 'icrs') return;
    o.layer ??= layer;
    this.points[layer].insert(o.position.u, o);
  }

  addFigures(rows: Figure[]) {
    this.figures = rows;
    const edges = new Set<string>();
    for (const [, name, , , boundary, lines] of rows) {
      const path = (points: Point[], bounds: boolean) => {
        for (let i = 1; i < points.length; i++) {
          const p = points[i - 1]!,
            q = points[i]!;
          if (bounds) {
            const edge = [String(p), String(q)].sort().join('/');
            if (edges.has(edge)) continue;
            edges.add(edge);
          }
          const a = vector(p),
            b = vector(q);
          const n = Math.max(1, Math.ceil(Math.acos(Math.min(1, dot(a, b))) / (2 * DEG)));
          let start = a;
          for (let j = 1; j <= n; j++) {
            const end = j === n ? b : unit(add(scale(a, n - j), scale(b, j)));
            (bounds ? this.bounds : this.lines).insert(start, { a: start, b: end, figure: name });
            start = end;
          }
        }
      };
      path(boundary, true);
      for (const line of lines) path(line, false);
    }
  }
}
