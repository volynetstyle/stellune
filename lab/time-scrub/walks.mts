// The skies of sky.mts (`steps`) against the random walks of lab/twilight (CI 51683011273, light that bends, straight lines
// of sight), and against one another: what the steps and the bending of the line of sight change.
//
//   node --experimental-strip-types lab/time-scrub/walks.mts <folder of the bands> <folder with a folder per variant>
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { between, colourApart, haze, RAD, say, seen, skies, type Skies } from './data.ts';

const [bands, variants] = process.argv.slice(2) as [string, string];
const files = (at: string): string[] =>
  readdirSync(at, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(`${at}/${e.name}`) : e.name.endsWith('.json') ? [`${at}/${e.name}`] : [],
  );
interface Walks {
  band: number;
  suns: number[];
  radiance: number[][][];
  covariance: number[][][][];
}
const walks = files(bands)
  .map((f) => JSON.parse(readFileSync(f, 'utf8')) as Walks)
  .sort((a, b) => a.band - b.band);
if (walks.length !== 16) throw new Error('bands are missing');
const SUNS = [5, 0, -3, -6, -9],
  ALTITUDE = [1.5, 10, 30, 50, 70],
  AZIMUTH = [0, 22.5, 45, 90, 135, 180];
const directions = [...ALTITUDE.flatMap((h) => AZIMUTH.map((a) => [h, a] as const)), [89.99, 0] as const];

/** 16 bands of all the light at a view and an azimuth, by the true angle to the Sun. */
function radiance(s: Skies, sun: number, view: number, azimuth: number) {
  const row = s.views.indexOf(view),
    t = s.suns.indexOf(sun),
    column = (azimuth / 180) * (s.azimuths - 1);
  if (row < 0 || t < 0 || column % 1) throw new Error(`no ${sun} ${view} ${azimuth}`);
  const at = 32 * ((t * s.views.length + row) * s.azimuths + column),
    p = haze(s, between(view * RAD, sun * RAD, azimuth * RAD));
  return Array.from({ length: 16 }, (_, b) => s.values[at + b]! + p * s.values[at + 16 + b]!);
}
const truth = SUNS.map((_, s) => directions.map((_, d) => walks.map((w) => w.radiance[s]![d]![1]!)));
const noise = SUNS.map((_, s) =>
  directions.map((_, d) => walks.map((w) => Math.sqrt(w.covariance[s]![d]![1]![1]!) / w.radiance[s]![d]![1]!)),
);
say('The walks: their noise in a band, %, the largest of all directions, the Sun at', SUNS.join(' '));
say('  ', ...noise.map((all) => 100 * Math.max(...all.flat())));

const rows: string[] = [];
for (const name of readdirSync(variants).sort()) {
  const folder = `${variants}/${name}`;
  for (const kind of ['today-32', 'today-128', 'straight-32', 'straight-64', 'straight-128', 'straight-512']) {
    if (!existsSync(`${folder}/${kind}.json`)) continue;
    const s = skies(`${folder}/${kind}`);
    const parts = SUNS.map((sun, k) => {
      const off = directions.map(([h, a], d) => {
        const got = radiance(s, sun, h, a),
          want = truth[k]![d]!;
        return {
          y: 100 * (seen(got)[1]! / seen(want)[1]! - 1),
          uv: 1000 * colourApart(seen(got), seen(want)),
          band: got.map((v, b) => 100 * (v / want[b]! - 1)),
        };
      });
      return {
        off,
        worst: off.reduce((a, b) => (Math.abs(b.y) > Math.abs(a.y) ? b : a)),
        colour: off.reduce((a, b) => (b.uv > a.uv ? b : a)),
      };
    });
    rows.push(
      [
        `${name} ${kind}`.padEnd(30),
        ...parts.map((p) => p.worst.y.toFixed(1).padStart(6)),
        ' |',
        ...parts.map((p) => p.off.at(-1)!.y.toFixed(1).padStart(6)),
        ' |',
        ...parts.map((p) => p.colour.uv.toFixed(1).padStart(5)),
      ].join(' '),
    );
    if (!/64|today-32/.test(kind) || !/^(now|finest|before)$/.test(name)) continue;
    console.log(`\n${name} ${kind}: over the walks, %, mean over the directions, by band; the Sun at`, ...SUNS);
    for (let b = 0; b < 16; b++)
      say(`  ${392.5 + 25 * b}`, ...parts.map((p) => p.off.reduce((sum, o) => sum + o.band[b]!, 0) / p.off.length));
    for (const k of [2, 3]) {
      console.log(`  luminance, %, and u'v' in thousandths, the Sun at ${SUNS[k]}: columns`, ...AZIMUTH);
      ALTITUDE.forEach((h, i) => {
        const line = parts[k]!.off.slice(i * AZIMUTH.length, (i + 1) * AZIMUTH.length);
        say(`  ${String(h).padStart(5)}`, ...line.map((o) => o.y), '|', ...line.map((o) => o.uv));
      });
    }
  }
}
console.log(
  `\nAgainst the walks: luminance %, the worst of ${directions.length} directions | the zenith | u'v' in thousandths, the worst; the Sun at`,
  ...SUNS,
);
for (const row of rows) console.log(row);

const base = readdirSync(variants)
    .map((name) => `${variants}/${name}`)
    .find((folder) => existsSync(`${folder}/straight-512.json`)),
  of = (kind: string) => skies(`${base}/${kind}`);
function compare(title: string, a: Skies, b: Skies) {
  const suns = a.suns.slice(4);
  console.log(`\n${title}: luminance, %, and u'v' in thousandths, the worst of all azimuths; rows: views; the Sun at`, ...suns);
  for (const view of a.views) {
    const at = suns.map((sun) => {
      let y = 0,
        uv = 0;
      for (let c = 0; c < a.azimuths; c++) {
        const azimuth = (180 * c) / (a.azimuths - 1),
          p = seen(radiance(a, sun, view, azimuth)),
          q = seen(radiance(b, sun, view, azimuth));
        if (Math.abs(p[1]! / q[1]! - 1) > Math.abs(y)) y = p[1]! / q[1]! - 1;
        uv = Math.max(uv, colourApart(p, q));
      }
      return `${(100 * y).toFixed(1).padStart(6)}${(1000 * uv).toFixed(1).padStart(5)}`;
    });
    console.log(String(view).padStart(6), at.join(' '));
  }
}
if (!base) process.exit(0);
const exact = of('straight-512');
for (const steps of [24, 32, 48, 64, 128]) compare(`${steps} steps over 512, straight`, of(`straight-${steps}`), exact);
compare('64 steps over 512, bent', of('bent-64'), of('bent-512'));
compare('bent lines of sight over straight, 512 steps', of('bent-512'), exact);
compare('today with 128 steps over the new shader, straight, 128', of('today-128'), of('straight-128'));
