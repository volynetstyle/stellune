// The towns: in the order of a hash, until every class of height is full. → places.json
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { groundAt } from './lib.mts';

export interface Place {
  name: string;
  latitude: number;
  longitude: number;
  summit: boolean;
}
const EDGES = [0, 50, 200, 500, 1500, Infinity],
  EACH = 50;
const SUMMITS: [string, number, number][] = [
  ['Mauna Kea', 19.8207, -155.468],
  ['Haleakala', 20.7097, -156.2533],
  ['Teide', 28.2724, -16.6425],
  ['Roque de los Muchachos', 28.7542, -17.8849],
  ['Cerro Paranal', -24.6272, -70.4042],
  ['La Silla', -29.2567, -70.7377],
  ['Mount Wilson', 34.2258, -118.0572],
  ['Sonnblick', 47.0541, 12.9577],
  ['Fuji', 35.3606, 138.7274],
  ['Kilimanjaro', -3.0758, 37.3533],
  ['Table Mountain', -33.9576, 18.4036],
  ['Pico', 38.4685, -28.3993],
];
const url =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_populated_places_simple.geojson';
const { features } = (await (await fetch(url)).json()) as {
  features: { properties: { ne_id: number; nameascii: string; adm0name: string; latitude: number; longitude: number } }[];
};
const order = features
  .map(({ properties: p }) => ({ p, key: createHash('sha256').update('sunrise ' + p.ne_id).digest('hex') }))
  .filter(({ p }) => Math.abs(p.latitude) <= 72)
  .sort((a, b) => (a.key < b.key ? -1 : 1));
const places: Place[] = [],
  full = EDGES.slice(1).map(() => 0);
let looked = 0;
for (let i = 0; i < order.length && full.some((n) => n < EACH); i += 64) {
  const some = order.slice(i, i + 64),
    heights = await Promise.all(some.map(({ p }) => groundAt(p.latitude, p.longitude, 11)));
  some.forEach(({ p }, j) => {
    looked++;
    // Sea floor and land under the sea both read as 0.
    if (!(heights[j]! > 0)) return;
    const c = EDGES.findLastIndex((e) => heights[j]! >= e);
    if (full[c]! >= EACH) return;
    full[c]!++;
    places.push({ name: `${p.nameascii}, ${p.adm0name}`, latitude: p.latitude, longitude: p.longitude, summit: false });
  });
}
for (const [name, latitude, longitude] of SUMMITS) places.push({ name, latitude, longitude, summit: true });
writeFileSync(process.argv[2]!, JSON.stringify(places));
console.log(`${features.length} towns, ${looked} looked at, classes ${full.join(' ')}, ${places.length} places`);
