// Run after build-sky.mts: exoplanet hosts are matched to the survey's stars. Then tools/build-catalog.mts compiles
// what this writes into the app's packed catalogue.
//
//   node --experimental-strip-types tools/build-atlas.mts <dir with the d3-celestial GeoJSON files and exo.csv>
//
// Writes tools/data/sky/constellations.json, deep-sky.json and exoplanets.json: [host, star id | null, RA°, Dec°,
// V, pc, [[planet, period d], …]]. A host that is a survey star takes its position and brightness from the star (RA,
// Dec and V are null); a host fainter than the survey keeps the archive's position and V.
import { readFileSync, writeFileSync } from 'node:fs';
import { canonical, numbered } from '../src/astro/designations.ts';
import { icrs } from '../src/astro/gaia.ts';
import { pixelOf, pixelsNear } from '../src/astro/healpix.ts';
import { recordAt, StarIdentities, type StarIdsFile } from '../src/astro/stars.ts';
import { RECORD, readRecords, tilePath, type SurveyManifest } from '../src/astro/survey.ts';
import { DEG, type Vec3 } from '../src/astro/vec.ts';
const dir = process.argv[2];
if (!dir) throw Error('Pass a directory containing d3-celestial GeoJSON files and exo.csv');
const read = (name: string) => readFileSync(dir + '/' + name, 'utf8');
const sky = 'public/data/sky/';
const sources = 'tools/data/sky/';
function save(name: string, data: unknown) {
  writeFileSync(sources + name + '.json', JSON.stringify(data));
}
type Point = [number, number];
interface Feature<T> {
  id: string;
  properties: Record<string, string>;
  geometry: { coordinates: T };
}
function features<T>(id: string): Feature<T>[] {
  return JSON.parse(read(id + '.json')).features;
}

const bounds = features<Point[][]>('constellations.bounds');
const lines = features<Point[][]>('constellations.lines');
const figures = features<Point>('constellations').map(({ id, properties, geometry }, i) => {
  if (bounds[i]?.id !== id || lines[i]?.id !== id) throw Error('Mismatched constellation ' + id);
  return [
    id,
    properties.name,
    ...geometry.coordinates,
    bounds[i]!.geometry.coordinates[0],
    lines[i]!.geometry.coordinates,
  ];
});
save('constellations', figures);

const caldwell = new Map(
  '188 40 4236 7023 I342 6543 2403 559 C9 663 7635 6946 457 869 6826 7243 147 185 I5146 7000 4449 7662 891 1275 2419 4244 6888 752 5005 7331 I405 4631 6992 6960 4889 4559 6885 4565 2392 3626 C41 7006 7814 7479 5248 2261 6934 2775 2237 2244 I1613 4697 3115 2506 7009 246 6822 2360 3242 4038 4039 247 7293 2362 253 5694 1097 6729 6302 300 2477 55 1851 3132 6124 6231 5128 6541 3201 5139 6352 6193 4945 5286 I2391 6397 1261 5823 6087 2867 3532 3372 6752 4755 6025 2516 3766 4609 C99 I2944 6744 I2602 2070 362 4833 104 6101 4372 3195'
    .split(' ')
    .map((x, i) => [/^\d/.test(x) ? 'NGC ' + x : x.replace(/^I/, 'IC ').replace(/^C/, 'C '), i + 1]),
);
caldwell.set('NGC 884', 14);
const proper: Record<string, string> = {
  'M 1': 'Crab Nebula',
  'M 8': 'Lagoon Nebula',
  'M 11': 'Wild Duck Cluster',
  'M 13': 'Hercules Cluster',
  'M 16': 'Eagle Nebula',
  'M 17': 'Omega Nebula',
  'M 20': 'Trifid Nebula',
  'M 27': 'Dumbbell Nebula',
  'M 31': 'Andromeda Galaxy',
  'M 33': 'Triangulum Galaxy',
  'M 40': 'Winnecke 4',
  'M 42': 'Orion Nebula',
  'M 44': 'Beehive Cluster',
  'M 45': 'Pleiades',
  'M 51': 'Whirlpool Galaxy',
  'M 57': 'Ring Nebula',
  'M 63': 'Sunflower Galaxy',
  'M 64': 'Black Eye Galaxy',
  'M 81': 'Bode’s Galaxy',
  'M 82': 'Cigar Galaxy',
  'M 97': 'Owl Nebula',
  'M 101': 'Pinwheel Galaxy',
  'M 102': 'Spindle Galaxy',
  'M 104': 'Sombrero Galaxy',
  'NGC 869': 'Double Cluster · h Persei',
  'NGC 884': 'Double Cluster · χ Persei',
  'NGC 7000': 'North America Nebula',
  'NGC 2237': 'Rosette Nebula',
  'NGC 4565': 'Needle Galaxy',
  'NGC 7293': 'Helix Nebula',
  'NGC 5139': 'Omega Centauri',
  'NGC 104': '47 Tucanae',
  'NGC 2070': 'Tarantula Nebula',
  'NGC 3372': 'Carina Nebula',
  'NGC 5128': 'Centaurus A',
  'B 33': 'Horsehead Nebula',
  'C 9': 'Cave Nebula',
  'C 41': 'Hyades',
  'C 99': 'Coalsack Nebula',
};
const related: Record<string, string[]> = {
  'M 31': ['M 32', 'M 110'],
  'M 32': ['M 31'],
  'M 110': ['M 31'],
  'M 42': ['M 43'],
  'M 43': ['M 42'],
  'NGC 869': ['NGC 884'],
  'NGC 884': ['NGC 869'],
  'M 81': ['M 82'],
  'M 82': ['M 81'],
};
const objects = features<Point>('dsos.14');
// Complete the cross-identifications absent in this edition. M102 follows the NGC 5866 identification.
function add(id: string, desig: string, ra: number, dec: number, type: string, mag: number, dim: string) {
  objects.push({ id, properties: { desig, type, mag: String(mag), dim }, geometry: { coordinates: [ra, dec] } });
}
add('M 40', 'M 40', 185.6, 58.083, 'double', 8.4, '0.8');
add('NGC 4192', 'M 98', 183.45, 14.9, 's', 10.1, '9.8x2.8');
add('NGC 5866', 'M 102', 226.62, 55.763, 's0', 9.9, '4.7x1.9');
add('NGC 4559', 'NGC 4559', 189, 27.967, 's', 9.8, '10x4');
add('NGC 4565', 'NGC 4565', 189.075, 25.983, 's', 9.6, '16x3');
add('NGC 2237', 'NGC 2237', 98.075, 5.05, 'bn', 999, '80x60');
const dso = objects.flatMap(({ id, properties: p, geometry }) => {
  const name = p.desig!,
    c = caldwell.get(id);
  if (
    id === 'NGC 6523' ||
    (!proper[name] && !c && !/^(M |B |Sh2 )/.test(name) && (!/^(NGC|IC) /.test(id) || +p.mag! > 11))
  )
    return [];
  const aliases = new Set([name, id]);
  if (c) {
    aliases.add('C ' + c);
    aliases.add('Caldwell ' + c);
  }
  if (id === 'M 8') aliases.add('NGC 6523');
  if (id === 'C 9') aliases.add('Sh2 155');
  const [major, minor] = p.dim!.split('x').map(parseFloat);
  const mag = +p.mag!;
  return [
    [
      proper[name] ?? name,
      [...aliases],
      ...geometry.coordinates,
      name === 'M 45' ? 'oc' : p.type,
      mag >= 90 || p.type === 'dn' ? null : mag,
      major,
      minor ?? major,
      name === 'M 31' ? 37.7 : null,
      related[name],
    ],
  ];
});
save('deep-sky', dso);

const hosts = new Map<string, [number, number, number | null, number | null, Map<string, number | null>]>();
for (const line of read('exo.csv').trim().split(/\r?\n/).slice(1)) {
  const match = line.match(/^"([^"]+)","([^"]+)",([^,]+),([^,]+),([^,]*),([^,]*),([^,]*)$/);
  if (!match) throw Error('Bad PSCompPars row ' + line);
  const [, host, planet, ra, dec, pc, v, period] = match;
  if (!hosts.has(host!)) hosts.set(host!, [+ra!, +dec!, v ? +v : null, pc ? +pc : null, new Map()]);
  hosts.get(host!)![4].set(planet!, period ? +period : null);
}

// The survey's stars and their designations.
const bytes = (file: string) => {
  const b = readFileSync(sky + file);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer;
};
const manifest = JSON.parse(readFileSync(sky + 'stars.json', 'utf8')) as SurveyManifest;
const records = new Float32Array(manifest.count * RECORD);
for (const { order, tiles } of manifest.levels)
  for (const [pixel, first, count] of tiles)
    records.set(readRecords(bytes(tilePath(order, pixel)), count), first * RECORD);
const record = (i: number) => records.subarray(i * RECORD, (i + 1) * RECORD);
const identities = new StarIdentities(JSON.parse(readFileSync(sources + 'star-ids.json', 'utf8')) as StarIdsFile);
identities.setNumbers(bytes('star-numbers.bin'));
const byKey = new Map<string, number[]>();
for (const i of identities.named())
  for (const d of identities.designations(i)) byKey.set(canonical(d), [...(byKey.get(canonical(d)) ?? []), i]);
function named(name: string): number[] {
  const key = canonical(name),
    n = numbered(key);
  if (!n) return byKey.get(key) ?? [];
  const i = identities.byNumber(...n);
  return i === undefined ? [] : [i];
}
const ARCSEC = DEG / 3600;
const separation = (a: Vec3, b: Vec3) =>
  2 * Math.asin(Math.min(1, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2));
// Archive positions are mostly Gaia's (J2015.5–2016), some Hipparcos' (J1991.25) or J2000.
const EPOCHS = [1991.25, 2000, 2016];
const offset = (u: Vec3, i: number) => Math.min(...EPOCHS.map((e) => separation(u, recordAt(record(i), e))));
const motion = (i: number) => Math.hypot(records[i * 9 + 3]!, records[i * 9 + 4]!, records[i * 9 + 5]!);
// The stars by HEALPix pixel of order 9 (7′) at J2000: sorted ids and their pixels.
const ORDER = 9;
const pixels = Uint32Array.from({ length: manifest.count }, (_, i) =>
  pixelOf(ORDER, [records[i * 9]!, records[i * 9 + 1]!, records[i * 9 + 2]!]),
);
const sorted = Uint32Array.from({ length: manifest.count }, (_, i) => i).sort(
  (a, b) => pixels[a]! - pixels[b]! || a - b,
);
function nearby(u: Vec3) {
  const out: number[] = [];
  for (const pixel of pixelsNear(ORDER, u, 0.0006)) {
    let lo = 0,
      hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (pixels[sorted[mid]!]! < pixel) lo = mid + 1;
      else hi = mid;
    }
    for (; lo < sorted.length && pixels[sorted[lo]!] === pixel; lo++) out.push(sorted[lo]!);
  }
  return out;
}
// A name match must also agree in position, a match by position alone also in brightness. A fast star is allowed ten
// years of its motion: HYG places some fast stars years of motion away from J2000 (as tools/build-sky.mts allows).
const NAMED = 15 * ARCSEC,
  CLOSE = 3 * ARCSEC,
  BRIGHTNESS = 1.5,
  FAST = 0.5 * ARCSEC;
const how = { name: 0, position: 0, none: 0 };
function match(name: string, ra: number, dec: number, v: number | null): number | undefined {
  const u = icrs(ra * DEG, dec * DEG);
  const best = (candidates: number[], limit: (i: number) => number, check: boolean) => {
    let found: number | undefined,
      least = Infinity;
    for (const i of candidates) {
      const d = offset(u, i);
      if (d < limit(i) && d < least && (!check || v === null || Math.abs(records[i * 9 + 7]! - v) < BRIGHTNESS)) {
        least = d;
        found = i;
      }
    }
    return found;
  };
  const component = name.replace(/ [A-D]$/, '');
  const years = (i: number) => (motion(i) > FAST ? 10 * motion(i) : 0);
  let star = best([...named(name), ...(component !== name ? named(component) : [])], (i) => NAMED + years(i), false);
  if (star !== undefined) return (how.name++, star);
  star = best(nearby(u), (i) => CLOSE + years(i), true);
  if (star !== undefined) return (how.position++, star);
  return (how.none++, undefined);
}

const systems = [...hosts].sort(([a], [b]) => (a < b ? -1 : 1));
const exoplanets = systems.map(([name, [ra, dec, v, pc, planets]]) => {
  const star = match(name, ra, dec, v);
  return [name, star ?? null, ...(star === undefined ? [ra, dec, v] : [null, null, null]), pc, [...planets].sort()];
});
const shared = new Map<number, string[]>();
for (const [name, star] of exoplanets)
  if (star !== null) shared.set(star as number, [...(shared.get(star as number) ?? []), name as string]);
save('exoplanets', exoplanets);
console.log(
  { figures: figures.length, dso: dso.length, systems: systems.length, ...how },
  'hosts sharing a star:',
  [...shared.values()].filter((n) => n.length > 1),
);
