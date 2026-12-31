// The catalogue compiler: every catalogue Stellune carries, in its source form (tools/data/sky, written by
// build-sky.mts and build-atlas.mts), becomes Stellune's own model, keyed by object id (src/astro/catalog.ts).
//
//   node --experimental-strip-types tools/build-catalog.mts
//
// Writes, gzip-compressed packed files (src/astro/packed.ts):
//   public/data/sky/catalog.bin   what each object is and is called: the bodies, the constellations, the deep-sky
//                                 objects and the exoplanet hosts beyond the survey as entries; the survey's named stars,
//                                 multiple systems and planetary systems; relations as id ranges; the search index of
//                                 canonical keys;
//   public/data/sky/atlas.bin     where the atlas layers are: HEALPix buckets of the deep-sky objects, the exoplanet
//                                 hosts and the constellations' label points, the figures and the boundaries as 2°
//                                 segments (each boundary edge once), and the boundary rings;
//   public/data/sky/hosts-hyg.bin, hosts-gaia.bin
//                                 not packed: float32 x, y, z of the hosts that are survey stars, in the order of the atlas.
// Positions of the survey's stars stay in the survey's tiles; the atlas buckets them by their J2000 direction.
// A new catalogue extends this compiler, not the app.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { cross } from '../src/physics/lens.ts';
import {
  ATLAS_ORDER,
  BODIES,
  BODY_NAMES,
  BODY_TYPES,
  ENTRY,
  NONE,
  STAR_FLAG,
  type AtlasMeta,
  type CatalogMeta,
} from '../src/astro/catalog-format.ts';
import { canonical } from '../src/astro/designations.ts';
import { icrs } from '../src/astro/gaia.ts';
import { pixelCentre, pixelOf } from '../src/astro/healpix.ts';
import { PackWriter } from '../src/astro/packed.ts';
import { StarIdentities, type StarIdsFile } from '../src/astro/stars.ts';
import { RECORD } from '../src/astro/survey.ts';
import { readSurvey } from './survey.mts';
import { add, DEG, dot, scale, unit, type Vec3 } from '../src/astro/vec.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const source = <T,>(name: string) => JSON.parse(readFileSync(`${root}tools/data/sky/${name}`, 'utf8')) as T;
const sky = `${root}public/data/sky/`;

type Point = [number, number];
/** [IAU abbreviation, name, label RA°, label Dec°, boundary, figure polylines] (build-atlas.mts). */
type Figure = [string, string, number, number, Point[], Point[][]];
/** [name, designations, RA°, Dec°, type, V, major′, minor′, PA°, related designations] (build-atlas.mts). */
type DeepSky = [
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
/** [host, star id, RA°, Dec°, V, pc, [[planet, period d]]] (build-atlas.mts); no star id beyond the survey. */
type Exoplanets = [
  string,
  number | null,
  number | null,
  number | null,
  number | null,
  number | null,
  [string, number | null][],
];

const DEEP_TYPES: Record<string, string> = {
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
  lens: 'Gravitational lens',
};
const vector = ([a, d]: Point): Vec3 => icrs(a * DEG, d * DEG);

const figures = source<Figure[]>('constellations.json');
const deep = source<DeepSky[]>('deep-sky.json');
deep.push([
  'Einstein Cross',
  ['Q2237+0305', 'QSO 2237+0305', "Huchra's Lens"],
  cross.ra,
  cross.dec,
  'lens',
  cross.galaxyMagnitude,
  null,
  null,
  null,
  null,
]);
const exoplanets = source<Exoplanets[]>('exoplanets.json');
const identities = new StarIdentities(source<StarIdsFile>('star-ids.json'));
const survey = readSurvey(sky);
const S = survey.count;
if (identities.count !== S) throw Error(`star-ids.json is for ${identities.count} stars, the survey has ${S}`);
const records = survey.all();
const record = (i: number): Vec3 => [records[i * RECORD]!, records[i * RECORD + 1]!, records[i * RECORD + 2]!];

const types: string[] = [];
const typeOf = (name: string) => (types.includes(name) ? types.indexOf(name) : types.push(name) - 1);
const labelStarIds: number[] = [];
const catalog = new PackWriter<CatalogMeta>({ stars: S, types, labelStarIds });
const str = (s: string) => catalog.string(s);

// ---------------------------------------------------------------- entries: every object that is not a survey star
interface Entry {
  kind: number;
  type: string;
  identities: string[];
  dir?: Vec3;
  v?: number | null;
  shape?: [number, number, number];
  related?: string[];
}
const entries: Entry[] = BODIES.map((_, b) => ({
  kind: ENTRY.body,
  type: BODY_TYPES[b]!,
  identities: [BODY_NAMES[b]!],
}));
const constellationEntry = figures.map(
  ([abbreviation, name, ra, dec]) =>
    S +
    entries.push({
      kind: ENTRY.constellation,
      type: 'Constellation',
      identities: [name, abbreviation],
      dir: vector([ra, dec]),
    }) -
    1,
);
const deepEntry = deep.map(
  ([name, designations, ra, dec, type, v, major, minor, pa, related]) =>
    S +
    entries.push({
      kind: ENTRY.deep,
      type: DEEP_TYPES[type] ?? 'Galaxy',
      identities: [name, ...designations.filter((d) => d !== name)],
      dir: vector([ra, dec]),
      v,
      // A missing position angle leaves the orientation, and so the minor axis, unknown.
      shape: major ? [major, pa !== null && minor ? minor : major, pa ?? NaN] : undefined,
      related: related ?? [],
    }) -
    1,
);
/** Each host's object: its survey star, or an entry of its own when it is fainter than the survey. */
const hostObject = exoplanets.map(
  ([name, star, ra, dec, v]) =>
    star ??
    S +
      entries.push({
        kind: ENTRY.host,
        type: 'Star',
        identities: [name],
        dir: vector([ra!, dec!]),
        v,
      }) -
      1,
);

// ---------------------------------------------------------------- planetary systems, by host object
interface System {
  name: string;
  distance: number;
  planets: [string, number][];
}
const systems = new Map<number, System>();
exoplanets.forEach(([name, , , , , pc, planets], row) => {
  const id = hostObject[row]!;
  let s = systems.get(id);
  if (!s) systems.set(id, (s = { name, distance: NaN, planets: [] }));
  if (pc && !(s.distance > 0)) s.distance = pc;
  for (const [planet, days] of planets)
    if (!s.planets.some(([p]) => p === planet)) s.planets.push([planet, days ?? NaN]);
});
const hostNames = new Map<number, string[]>();
exoplanets.forEach(([name], row) =>
  hostNames.set(hostObject[row]!, [...(hostNames.get(hostObject[row]!) ?? []), name]),
);

// ---------------------------------------------------------------- the survey's stars with names, systems or planets
const starIds = [...new Set([...identities.named(), ...hostObject.filter((id) => id < S)])].sort((a, b) => a - b);
const starSystems: { label: string; members: readonly number[] }[] = [];
const systemIndex = new Map<object, number>();
const starColumns = {
  flags: [] as number[],
  start: [0] as number[],
  designations: [] as number[],
  system: [] as number[],
};
for (const i of starIds) {
  const own = identities.designations(i);
  const proper = identities.name(i);
  if (proper && records[i * RECORD + 7]! < 2) labelStarIds.push(i);
  // The host's names join its designations (one key each): what the archive calls it finds it and is shown.
  const all = [...own];
  for (const name of hostNames.get(i) ?? []) if (!all.some((d) => canonical(d) === canonical(name))) all.push(name);
  starColumns.designations.push(...all.map(str));
  starColumns.start.push(starColumns.designations.length);
  starColumns.flags.push(
    (identities.titled(i) ? STAR_FLAG.titled : 0) |
      (identities.variable(i) ? STAR_FLAG.variable : 0) |
      (proper ? STAR_FLAG.proper : 0) |
      (systems.has(i) ? STAR_FLAG.host : 0),
  );
  const system = identities.system(i);
  if (system && !systemIndex.has(system)) systemIndex.set(system, starSystems.push(system) - 1);
  starColumns.system.push(system ? systemIndex.get(system)! : -1);
}

// ---------------------------------------------------------------- the search index, in the order results are ranked
const index: [number, string[]][] = [];
entries.forEach((e, k) => e.kind === ENTRY.body && index.push([S + k, e.identities]));
// The named stars by id, from their designations without catalogue numbers (those are searched by number).
for (const i of identities.named()) index.push([i, [...identities.designations(i), ...identities.aliases(i)]]);
figures.forEach((_, row) => index.push([constellationEntry[row]!, entries[constellationEntry[row]! - S]!.identities]));
deep.forEach((_, row) => index.push([deepEntry[row]!, entries[deepEntry[row]! - S]!.identities]));
exoplanets.forEach(([name, , , , , , planets], row) =>
  index.push([hostObject[row]!, [name, ...planets.map(([p]) => p)]]),
);
const keys = index.map(([id, names]) => [id, names.map(canonical)] as const);
/** The first object with exactly this designation, as a search for it would answer. */
function owner(designation: string): number {
  const key = canonical(designation);
  const found = keys.find(([, k]) => k.includes(key));
  return found ? found[0] : NONE;
}

// ---------------------------------------------------------------- catalog.bin
const E = entries.length;
const f64 = (n: number, at: (k: number) => number[]) =>
  Float64Array.from({ length: n * at(0).length }, (_, j) => at(Math.floor(j / at(0).length))[j % at(0).length]!);
const ranges = <T,>(rows: T[], items: (row: T) => number[]) => {
  const start = [0],
    all: number[] = [];
  for (const row of rows) start.push(all.push(...items(row)));
  return [start, all] as const;
};
const [entryStart, entryDesignations] = ranges(entries, (e) => e.identities.map(str));
const [relatedStart, relatedName] = ranges(entries, (e) => (e.related ?? []).map(str));
const [, relatedTarget] = ranges(entries, (e) => (e.related ?? []).map(owner));
const hosts = [...systems].sort(([a], [b]) => a - b);
const [planetStart, planetName] = ranges(hosts, ([, s]) => s.planets.map(([p]) => str(p)));
const [, planetPeriodRows] = ranges(hosts, ([, s]) => s.planets.map(([, d]) => d));
const [systemStart, systemMembers] = ranges(starSystems, (s) => [...s.members]);
const [searchStart, searchKey] = ranges(keys, ([, k]) => k.map(str));
catalog
  .column(
    'entry.kind',
    'u8',
    entries.map((e) => e.kind),
  )
  .column(
    'entry.type',
    'u8',
    entries.map((e) => typeOf(e.type)),
  )
  .column(
    'entry.direction',
    'f64',
    f64(E, (k) => entries[k]!.dir ?? [0, 0, 0]),
  )
  .column(
    'entry.v',
    'f64',
    entries.map((e) => e.v ?? NaN),
  )
  .column(
    'entry.shape',
    'f64',
    f64(E, (k) => entries[k]!.shape ?? [NaN, NaN, NaN]),
  )
  .column('entry.start', 'u32', entryStart)
  .column('entry.designations', 'u32', entryDesignations)
  .column('related.start', 'u32', relatedStart)
  .column('related.name', 'u32', relatedName)
  .column('related.target', 'u32', relatedTarget)
  .column('star.id', 'u32', starIds)
  .column('star.flags', 'u8', starColumns.flags)
  .column('star.start', 'u32', starColumns.start)
  .column('star.designations', 'u32', starColumns.designations)
  .column('star.system', 'i32', starColumns.system)
  .column(
    'system.label',
    'u32',
    starSystems.map((s) => str(s.label)),
  )
  .column('system.start', 'u32', systemStart)
  .column('system.members', 'u32', systemMembers)
  .column(
    'host.object',
    'u32',
    hosts.map(([id]) => id),
  )
  .column(
    'host.name',
    'u32',
    hosts.map(([, s]) => str(s.name)),
  )
  .column(
    'host.distance',
    'f64',
    hosts.map(([, s]) => s.distance),
  )
  .column('planet.start', 'u32', planetStart)
  .column('planet.name', 'u32', planetName)
  .column('planet.period', 'f64', planetPeriodRows)
  .column('search.start', 'u32', searchStart)
  .column('search.keys', 'u32', searchKey)
  .column(
    'search.target',
    'u32',
    keys.map(([id]) => id),
  );

// ---------------------------------------------------------------- atlas.bin
const atlas = new PackWriter<AtlasMeta>({ order: ATLAS_ORDER });
/** Items in HEALPix buckets of ATLAS_ORDER, in the order they were added. A bucket's centre is its first item's place,
 *  and for the hosts, which are stars of the survey, that of the pixel: atlas.bin has no place of theirs. */
function buckets(name: string, items: [Vec3, number[]][]) {
  const byPixel = new Map<number, { centre: Vec3; items: number[][] }>();
  for (const [u, item] of items) {
    const pixel = pixelOf(ATLAS_ORDER, u);
    let b = byPixel.get(pixel);
    if (!b) byPixel.set(pixel, (b = { centre: name === 'hosts' ? pixelCentre(ATLAS_ORDER, pixel) : u, items: [] }));
    b.items.push(item);
  }
  const list = [...byPixel.values()];
  const [start, flat] = ranges(list, (b) => b.items.flat());
  atlas
    .column(
      `${name}.centre`,
      'f64',
      list.flatMap((b) => b.centre),
    )
    .column(
      `${name}.start`,
      'u32',
      start.map((n) => n / items[0]![1].length),
    );
  return flat;
}
/** A point layer: object ids with their J2000 directions, each object once. */
function points(name: string, members: [number, Vec3][]) {
  const seen = new Set<number>();
  const kept = members.filter(([id]) => !seen.has(id) && seen.add(id));
  const flat = buckets(
    name,
    kept.map(([id, u]) => [u, [id]]),
  );
  atlas.column(`${name}.object`, 'u32', flat);
  return flat;
}
points(
  'deep',
  deep.map((_, row) => [deepEntry[row]!, entries[deepEntry[row]! - S]!.dir!]),
);
const hosted = points(
  'hosts',
  exoplanets.map((_, row) => {
    const id = hostObject[row]!;
    return [id, id < S ? record(id) : entries[id - S]!.dir!];
  }),
);
// Where the hosts among the survey's stars are, before their tiles arrive: a file for each catalogue, as its licence asks.
for (const [catalogue, from, to] of [
  ['hyg', 0, survey.gaia],
  ['gaia', survey.gaia, S],
] as const)
  writeFileSync(
    `${sky}hosts-${catalogue}.bin`,
    new Uint8Array(Float32Array.from(hosted.filter((id) => id >= from && id < to).flatMap(record)).buffer),
  );
points(
  'figures',
  figures.map((_, row) => [constellationEntry[row]!, entries[constellationEntry[row]! - S]!.dir!]),
);

// Figures and boundaries in 2° segments between vertices; consecutive segments of a path share a vertex.
const lineVertices: Vec3[] = [],
  boundVertices: Vec3[] = [];
const lineSegments: [Vec3, number[]][] = [],
  boundSegments: [Vec3, number[]][] = [];
const edges = new Set<string>();
for (const [, , , , boundary, lines] of figures) {
  const path = (points: Point[], bounds: boolean) => {
    const vertices = bounds ? boundVertices : lineVertices,
      segments = bounds ? boundSegments : lineSegments;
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
      let start = vertices.push(a) - 1;
      for (let j = 1; j <= n; j++) {
        const end = vertices.push(j === n ? b : unit(add(scale(a, n - j), scale(b, j)))) - 1;
        segments.push([vertices[start]!, [start, end]]);
        start = end;
      }
    }
  };
  path(boundary, true);
  for (const line of lines) path(line, false);
}
for (const [name, vertices, segments] of [
  ['lines', lineVertices, lineSegments],
  ['bounds', boundVertices, boundSegments],
] as const) {
  const flat = buckets(name, segments);
  atlas
    .column(`${name}.vertex`, 'f64', vertices.flat())
    .column(
      `${name}.a`,
      'u32',
      flat.filter((_, j) => j % 2 === 0),
    )
    .column(
      `${name}.b`,
      'u32',
      flat.filter((_, j) => j % 2 === 1),
    );
}
// The boundary rings, for the constellation a direction lies in: RA and Dec in degrees, as the source gives them.
const [ringStart, ringPoints] = ranges(figures, ([, , , , ring]) => ring.flat());
atlas
  .column('ring.object', 'u32', constellationEntry)
  .column(
    'ring.label',
    'f64',
    figures.flatMap(([, , ra, dec]) => [ra, dec]),
  )
  .column(
    'ring.start',
    'u32',
    ringStart.map((n) => n / 2),
  )
  .column('ring.points', 'f64', ringPoints);

for (const [file, pack] of [
  ['catalog.bin', catalog],
  ['atlas.bin', atlas],
] as const) {
  const bytes = pack.bytes();
  const gz = gzipSync(bytes, { level: 9 });
  writeFileSync(sky + file, gz);
  console.log(`${file}: ${bytes.length.toLocaleString('en')} B, ${gz.length.toLocaleString('en')} B gzip`);
}
console.log({
  stars: starIds.length,
  entries: E,
  systems: starSystems.length,
  hosts: hosts.length,
  keys: searchKey.length,
  types,
});
