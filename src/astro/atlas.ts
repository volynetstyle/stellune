import { icrs, cellId } from './gaia.ts';
import { DEG, dot, cross, scale, add, unit, type Vec3 } from './vec.ts';
import { starDirection, type Sky } from './sky.ts';

type Point = [number, number];
export type Figure = [string, string, number, number, Point[], Point[][]];
export type DeepSky = [
  string,
  string[],
  number,
  number,
  string,
  number | null,
  number | null,
  number | null,
  number | null,
  string[] | null,
];
export type Host = [string, number, number, number | null, number | null, number];
export type Layer = 'deep' | 'hosts' | 'figures' | 'lines' | 'bounds';
export interface Target {
  name: string;
  type: string;
  aliases?: string[];
  position?: Vec3;
  direction: (sky: Sky) => Vec3;
  magnitude?: number | null;
  layer?: Layer;
  outline?: Vec3[];
  extent?: [number, number, number, number, number];
  details?: string;
  related?: string[];
  star?: number;
  host?: number;
  source?: string;
}
const types: Record<string, string> = {
  oc: 'Open cluster',
  gc: 'Globular cluster',
  gg: 'Galaxy group',
  dn: 'Dark nebula',
  bn: 'Bright nebula',
  sfr: 'Star-forming region',
  rn: 'Reflection nebula',
  en: 'Emission nebula',
  pn: 'Planetary nebula',
  snr: 'Supernova remnant',
  double: 'Double star',
};
const zero: Vec3 = [0, 0, 0];
export const fixed = (sky: Sky, u: Vec3) => starDirection(sky, u, zero, 0);
export const key = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f\s.\-]+/g, '')
    .replace(/^messier/, 'm');
const vector = ([a, d]: Point) => icrs(a * DEG, d * DEG);

export function footprint(ra: number, dec: number, major: number, minor: number, pa: number) {
  const u = vector([ra, dec]),
    north = vector([ra, dec + 90]),
    east = vector([ra + 90, 0]);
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
export class LayerIndex<T> {
  readonly buckets = new Map<number, Bucket<T>>();
  readonly list: Bucket<T>[] = [];
  insert(p: Vec3, item: T) {
    const id = cellId(p);
    let bucket = this.buckets.get(id);
    if (!bucket) {
      this.buckets.set(id, (bucket = { center: p, items: [] }));
      this.list.push(bucket);
    }
    bucket.items.push(item);
  }
}

export class Atlas {
  readonly objects: Target[] = [];
  readonly points = {
    deep: new LayerIndex<Target>(),
    hosts: new LayerIndex<Target>(),
    figures: new LayerIndex<Target>(),
  };
  readonly lines = new LayerIndex<Segment>();
  readonly bounds = new LayerIndex<Segment>();
  figures: Figure[] = [];
  private point(layer: 'deep' | 'hosts' | 'figures', ra: number, dec: number, props: Omit<Target, 'direction'>) {
    const position = vector([ra, dec]);
    const target: Target = { ...props, position, layer, direction: (sky) => fixed(sky, position) };
    this.points[layer].insert(position, target);
    this.objects.push(target);
    return target;
  }
  addDeep(rows: DeepSky[]) {
    for (const [name, aliases, ra, dec, type, magnitude, major, minor, pa, related] of rows) {
      const dims = major ? major + '′' + (minor && minor !== major ? ' × ' + minor + '′' : '') : '';
      const details = [dims, pa != null ? 'PA ' + pa + '°' : ''].filter(Boolean).join(' · ');
      const target = this.point('deep', ra, dec, {
        name,
        aliases,
        type: types[type] ?? 'Galaxy',
        magnitude,
        details,
        related: related ?? [],
      });
      // A missing PA only constrains the extent, not the orientation.
      if (major) target.extent = [ra, dec, major, pa != null && minor ? minor : major, pa ?? 0];
    }
  }
  addHosts(rows: Host[]) {
    rows.forEach(([name, ra, dec, magnitude, pc, count], host) => {
      this.point('hosts', ra, dec, {
        name,
        type: 'Exoplanet host',
        host,
        magnitude,
        aliases: name === '51 Peg' ? ['51 Pegasi', 'Helvetios'] : [],
        details:
          count + ' planet' + (count === 1 ? '' : 's') + (pc ? ' · ' + (pc * 3.26156).toPrecision(4) + ' ly' : ''),
      });
    });
  }
  addFigures(rows: Figure[]) {
    this.figures = rows;
    const edges = new Set<string>();
    for (const [id, name, ra, dec, boundary, lines] of rows) {
      this.point('figures', ra, dec, { name, type: 'Constellation', aliases: [id] });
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
