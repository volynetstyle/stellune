import { mkdir, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

// HYG v3.8 is CC BY-SA 4.0. Only naked-eye stars are distributed by Stellune.
const source =
  'https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/v3/hyg_v38.csv.gz';
const response = await fetch(source, { signal: AbortSignal.timeout(60000) });
if (!response.ok) throw new Error(`HYG download: ${response.status}`);
const csv = gunzipSync(Buffer.from(await response.arrayBuffer())).toString('utf8');
function splitRow(line) {
  return [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map((match) =>
    match[1].replace(/^"|"$/g, '').replaceAll('""', '"'),
  );
}
const rows = csv.trim().split(/\r?\n/);
const columns = splitRow(rows.shift());
const stars = [];
for (const line of rows) {
  const fields = splitRow(line);
  const row = Object.fromEntries(columns.map((key, index) => [key, fields[index]]));
  if (!row.hip || !row.mag || Number(row.mag) > 6.5) continue;
  stars.push([
    Number(row.hip),
    Number(row.ra),
    Number(row.dec),
    Number(row.mag),
    row.ci ? Number(row.ci) : 0.65,
    row.proper || row.bf.trim() || `HIP ${row.hip}`,
    Number(row.pmra) || 0,
    Number(row.pmdec) || 0,
  ]);
}
stars.sort((a, b) => a[3] - b[3]);
await mkdir('src/data', { recursive: true });
await writeFile('src/data/stars.json', JSON.stringify(stars));
console.log(`Saved ${stars.length} real stars to src/data/stars.json`);
