// The skies of the variants (`judge` of sky.mts) over those of the finest, `z-finest`: luminance and colour, the worst of
// all views and azimuths by the height of the Sun, by day and in twilight.
//
//   node --experimental-strip-types lab/time-scrub/fields.mts <folder with a folder per variant>
import { readdirSync } from 'node:fs';
import { between, colourApart, haze, RAD, seen, skies, type Skies } from './data.ts';

const folder = process.argv[2]!,
  finest = skies(`${folder}/${process.argv[3] ?? 'finest'}/bent-64`),
  names = readdirSync(folder)
    .sort()
    .filter((name) => skies(`${folder}/${name}/bent-64`).suns.length === finest.suns.length);
const light = (s: Skies, t: number, row: number, c: number) => {
  const at = 32 * ((t * s.views.length + row) * s.azimuths + c),
    p = haze(s, between(s.views[row]! * RAD, s.suns[t]! * RAD, (Math.PI * c) / (s.azimuths - 1)));
  return Array.from({ length: 16 }, (_, b) => s.values[at + b]! + p * s.values[at + 16 + b]!);
};
const columns = finest.suns.map((sun) => String(sun).padStart(6)).join('');
const tables: [string, (off: { y: number; uv: number; v: number }[]) => number, number][] = [
  ['luminance, %, the worst', (all) => all.reduce((a, b) => (Math.abs(b.y) > Math.abs(a) ? b.y : a), 0), 100],
  ['luminance, %, the mean', (all) => all.reduce((a, b) => a + b.y, 0) / all.length, 100],
  ['V′, %, the worst', (all) => all.reduce((a, b) => (Math.abs(b.v) > Math.abs(a) ? b.v : a), 0), 100],
  ["u'v' in thousandths, the worst", (all) => Math.max(...all.map((a) => a.uv)), 1000],
];
const off = names.map((name) => {
  const s = skies(`${folder}/${name}/bent-64`);
  return s.suns.map((_, t) => {
    const all: { y: number; uv: number; v: number }[] = [];
    for (let row = 0; row < s.views.length; row++)
      for (let c = 0; c < s.azimuths; c++) {
        const a = seen(light(s, t, row, c)),
          b = seen(light(finest, t, row, c));
        all.push({ y: a[1]! / b[1]! - 1, v: a[3]! / b[3]! - 1, uv: colourApart(a, b) });
      }
    return all;
  });
});
for (const [title, of, by] of tables) {
  console.log(`\nOver the finest: ${title}; the Sun at\n${' '.repeat(22)}${columns}`);
  names.forEach((name, i) =>
    console.log(name.padEnd(22) + off[i]!.map((all) => (by * of(all)).toFixed(by === 1000 ? 2 : 2).padStart(6)).join('')),
  );
}
