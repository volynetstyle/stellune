// The geometry of the atlas layers (public/data/sky/atlas.bin, compiled by tools/build-catalog.mts): HEALPix buckets
// of the objects each point layer marks, the constellation figures and boundaries as segments between shared
// vertices, and the boundary rings. A view walks the buckets it intersects; nothing is built in the browser.
import type { AtlasMeta, ObjectId } from './catalog-format.ts';
import { icrs } from './gaia.ts';
import type { Packed } from './packed.ts';
import { add, cross, DEG, dot, scale, unit, type Vec3 } from './vec.ts';

/** Buckets of items: a bucket's centre (one of its items' places) and its range of items. */
interface Buckets {
  readonly centre: Float64Array;
  readonly start: Uint32Array;
}
/** Objects marked by a point layer, with their J2000 directions. */
export interface PointLayer extends Buckets {
  readonly object: Uint32Array;
  readonly direction: Float64Array;
}
/** Segments from vertex a to vertex b. */
export interface LineLayer extends Buckets {
  readonly vertex: Float64Array;
  readonly a: Uint32Array;
  readonly b: Uint32Array;
}
export interface Atlas {
  readonly deep: PointLayer;
  readonly hosts: PointLayer;
  readonly figures: PointLayer;
  readonly lines: LineLayer;
  readonly bounds: LineLayer;
  /** Each constellation's object, label point (RA°, Dec°) and boundary ring (RA°, Dec° pairs, close enough along the
   *  parallels of 1875 for great circles between them). */
  readonly ringObject: Uint32Array;
  readonly ringLabel: Float64Array;
  readonly ringStart: Uint32Array;
  readonly ringPoints: Float64Array;
}

/** `hosts`: where the hosts that are stars of the survey are, by catalogue, and the first star of the second. */
export function readAtlas(
  p: Packed<AtlasMeta>,
  stars: number,
  entries: Float64Array,
  hosts: { readonly hyg: Float32Array; readonly gaia: Float32Array; readonly first: number },
): Atlas {
  const buckets = (name: string): Buckets => ({
    centre: p.column(`${name}.centre`, 'f64'),
    start: p.column(`${name}.start`, 'u32'),
  });
  const points = (name: string): PointLayer => {
    const object = p.column(`${name}.object`, 'u32');
    const direction = new Float64Array(3 * object.length);
    let hyg = 0,
      gaia = 0;
    for (let i = 0; i < object.length; i++) {
      const id = object[i]!;
      const source = id >= stars ? entries : id < hosts.first ? hosts.hyg : hosts.gaia;
      const at = 3 * (id >= stars ? id - stars : id < hosts.first ? hyg++ : gaia++);
      if (at + 3 > source.length) throw Error('Invalid atlas reference in ' + name);
      for (let j = 0; j < 3; j++) direction[3 * i + j] = source[at + j]!;
    }
    if (name === 'hosts' && (3 * hyg !== hosts.hyg.length || 3 * gaia !== hosts.gaia.length))
      throw Error('Unused places of hosts');
    return { ...buckets(name), object, direction };
  };
  const lines = (name: string): LineLayer => ({
    ...buckets(name),
    vertex: p.column(`${name}.vertex`, 'f64'),
    a: p.column(`${name}.a`, 'u32'),
    b: p.column(`${name}.b`, 'u32'),
  });
  return {
    deep: points('deep'),
    hosts: points('hosts'),
    figures: points('figures'),
    lines: lines('lines'),
    bounds: lines('bounds'),
    ringObject: p.column('ring.object', 'u32'),
    ringLabel: p.column('ring.label', 'f64'),
    ringStart: p.column('ring.start', 'u32'),
    ringPoints: p.column('ring.points', 'f64'),
  };
}

const vector = (ra: number, dec: number) => icrs(ra * DEG, dec * DEG);

/** The constellation whose boundary contains the ICRS direction p. */
export function constellationAt(atlas: Atlas, p: Vec3): ObjectId | undefined {
  // Winding in the local tangent plane handles the poles, the RA seam and
  // Serpens' two disconnected components. Exclude the antipodal winding.
  const { ringObject, ringLabel, ringStart, ringPoints: r } = atlas;
  for (let c = 0; c < ringObject.length; c++) {
    // No constellation reaches 90° from its label. The tail of Hydra is 68° away from it.
    if (dot(vector(ringLabel[2 * c]!, ringLabel[2 * c + 1]!), p) < 0) continue;
    const first = ringStart[c]!,
      end = ringStart[c + 1]!;
    let a = vector(r[2 * (end - 1)]!, r[2 * (end - 1) + 1]!),
      winding = 0;
    for (let k = first; k < end; k++) {
      const b = vector(r[2 * k]!, r[2 * k + 1]!);
      winding += Math.atan2(dot(p, cross(a, b)), dot(a, b) - dot(a, p) * dot(b, p));
      a = b;
    }
    if (Math.abs(winding) > Math.PI) return ringObject[c];
  }
  return undefined;
}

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
