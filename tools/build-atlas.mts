import { readFileSync, writeFileSync } from 'node:fs';
const dir = process.argv[2];
if (!dir) throw Error('Pass a directory containing d3-celestial GeoJSON files and exo.csv');
const read = (name: string) => readFileSync(dir + '/' + name, 'utf8');
function save(name: string, data: unknown) {
  writeFileSync('public/data/' + name + '.json', JSON.stringify(data));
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
const systems = [...hosts].sort(([a], [b]) => (a < b ? -1 : 1));
save(
  'hosts',
  systems.map(([name, [ra, dec, mag, d, planets]]) => [name, ra, dec, mag, d, planets.size]),
);
save(
  'planets',
  systems.map(([, h]) => [...h[4]].sort()),
);
console.log({ figures: figures.length, dso: dso.length, systems: systems.length });
