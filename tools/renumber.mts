// The exoplanet hosts of tools/data/sky/exoplanets.json under the numbers of the new survey: what build-atlas.mts would give from the
// archive's table, by the identity that each star has in both surveys.
import { readFileSync, writeFileSync } from 'node:fs';
import { StarIdentities, type StarIdsFile } from '../src/astro/stars.ts';
import { RECORD, readRecords, readSources, sourceIdAt, surveyTiles } from '../src/astro/survey.ts';
const before = process.argv[2]!;
const ab = (path: string) => { const b = readFileSync(path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer; };
type Tile = { first: number; count: number; records: string; sources: string };
const older = (sky: string): Tile[] => JSON.parse(readFileSync(sky + '/stars.json', 'utf8')).levels.flatMap(({ order, tiles }: any) => tiles.map(([pixel, first, count]: number[]) => ({ first, count, records: `stars/N${order}/${pixel}.bin`, sources: `sources/N${order}/${pixel}.bin` })));
const newer = (sky: string): Tile[] => surveyTiles(['hyg', 'gaia'].map((n) => JSON.parse(readFileSync(`${sky}/${n}.json`, 'utf8'))));
function load(sky: string, ids: string, list: (sky: string) => Tile[]) {
  const tiles = list(sky), m = { count: tiles.reduce((s, t) => s + t.count, 0) };
  const records = new Float32Array(m.count * RECORD), source = new BigUint64Array(m.count);
  for (const tile of tiles) {
    records.set(readRecords(ab(sky + '/' + tile.records), tile.count), tile.first * RECORD);
    const s = readSources(ab(sky + '/' + tile.sources), tile.count);
    for (let i = 0; i < tile.count; i++) source[tile.first + i] = sourceIdAt(s, i);
  }
  const identities = new StarIdentities(JSON.parse(readFileSync(ids, 'utf8')) as StarIdsFile);
  identities.setNumbers(ab(sky + '/star-numbers.bin'));
  return { count: m.count, records, source, identities };
}
const old = load(before + '/sky', before + '/star-ids.json', older), now = load('public/data/sky', 'tools/data/sky/star-ids.json', newer);
const bySource = new Map<bigint, number>(), byName = new Map<string, number>();
now.source.forEach((s, i) => s && bySource.set(s, i));
const numbers = (x: typeof old, i: number) => x.identities.designations(i).filter((d) => /^(HIP|HD|HR|Gl|GJ|NN|Wo) /.test(d));
const hosts = JSON.parse(readFileSync('tools/data/sky/exoplanets.json', 'utf8')) as [string, number | null, ...unknown[]][];
for (const i of now.identities.named()) for (const d of now.identities.designations(i)) byName.set(d, byName.has(d) ? -1 : i);
let moved = 0, lost = 0, by = { source: 0, number: 0, name: 0, place: 0 }, far = 0;
for (const h of hosts) {
  const i = h[1];
  if (i === null) continue;
  let to = old.source[i] ? bySource.get(old.source[i]!) : undefined;
  if (to !== undefined) by.source++;
  if (to === undefined) for (const d of numbers(old, i)) { const m = /^(HIP|HD|HR) (\d+)$/.exec(d); const k = m ? now.identities.byNumber(m[1] as never, Number(m[2])) : byName.get(d); if (k !== undefined && k >= 0) { to = k; by.number++; break; } }
  if (to === undefined) for (const d of old.identities.designations(i)) { const k = byName.get(d); if (k !== undefined && k >= 0) { to = k; by.name++; break; } }
  if (to === undefined) {
    let best = Infinity;
    for (let k = 0; k < now.count; k++) { const d = Math.hypot(now.records[k * 9]! - old.records[i * 9]!, now.records[k * 9 + 1]! - old.records[i * 9 + 1]!, now.records[k * 9 + 2]! - old.records[i * 9 + 2]!); if (d < best) { best = d; to = k; } }
    if (best > 2e-5) { lost++; console.log('no star for', h[0], best); continue; }
    by.place++;
  }
  const d = Math.hypot(now.records[to! * 9]! - old.records[i * 9]!, now.records[to! * 9 + 1]! - old.records[i * 9 + 1]!, now.records[to! * 9 + 2]! - old.records[i * 9 + 2]!) * 206265;
  if (d > 1) { far++; console.log('moved by', d.toFixed(1) + '″', h[0], 'V', old.records[i * 9 + 7], now.records[to! * 9 + 7], old.source[i], now.source[to!], numbers(old, i).join(), numbers(now, to!).join()); }
  if (to !== i) moved++;
  h[1] = to!;
}
console.log({ hosts: hosts.length, moved, lost, far, by });
if (lost) process.exit(1);
writeFileSync('tools/data/sky/exoplanets.json', JSON.stringify(hosts));
