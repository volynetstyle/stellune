// Which pictures of the all-sky camera ALPACA on Paranal have the space station in them: the passes over Paranal from the archive of
// the station's way (branch data/orbits), against the list of pictures that ESO's archive gives by its query service.
//
//   node --experimental-transform-types lab/iss-light/paranal.mts <folder of data/orbits> [first year]
//
// Nothing but the list is asked for here. → out/paranal.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { horizontal, observerFrame, type Site } from '../../src/astro/earth.ts';
import { NAIF } from '../../src/astro/ephemeris.ts';
import { Orbit, readOrbit, type OrbitManifest } from '../../src/astro/orbit.ts';
import { passes } from '../../src/astro/passes.ts';
import { observeSatellite } from '../../src/astro/satellite.ts';
import { instant } from '../../src/astro/time.ts';
import { DEG, mul, sub, type Vec3 } from '../../src/astro/vec.ts';
import { loadEphemeris } from '../../tests/helpers.ts';

const [folder = '', year = '2023'] = process.argv.slice(2);
const PARANAL: Site = { latitude: -24.627, longitude: -70.404, height: 2635 };
const EXPOSURE = 120_000,
  STEP = 2000;
const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as OrbitManifest;
const utc = (tt: number) => {
  // The inverse of instant() to a millisecond.
  const guess = Date.UTC(2000, 0, 1, 12) + tt * 1000 - 69_184;
  return guess - (instant(guess).ttSec - tt) * 1000;
};
const ephemeris = loadEphemeris();

function look(orbit: Orbit, ms: number) {
  const t = instant(ms),
    chunk = ephemeris.chunk(t.tdbSec),
    frame = observerFrame(PARANAL, t),
    seen = observeSatellite(orbit, chunk, frame, t);
  const earth = chunk.positionInto(NAIF.earth, t.tdbSec, [0, 0, 0]);
  const height = (body: number) => horizontal(mul(frame.gcrsToEnu, sub(chunk.positionInto(body, t.tdbSec, [0, 0, 0]), earth) as Vec3)).elevation / DEG;
  return seen && { ms, seen, sun: height(NAIF.sun), moon: height(NAIF.moon), up: horizontal(seen.direction).elevation / DEG };
}

// ---- The list of pictures ----
async function pictures(from: string, to: string): Promise<{ id: string; ms: number }[]> {
  const query = `select dp_id, exp_start from dbo.raw where instrument = 'ALPACA' and exp_start between '${from}' and '${to}'`;
  for (let attempt = 1; ; attempt++)
    try {
      const response = await fetch('https://archive.eso.org/tap_obs/sync', {
        method: 'POST',
        body: new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'csv', MAXREC: '50000', QUERY: query }),
        signal: AbortSignal.timeout(60_000),
      });
      const text = await response.text();
      if (!response.ok || !text.startsWith('dp_id')) throw new Error(`${response.status} ${text.slice(0, 200)}`);
      return text.trim().split('\n').slice(1).map((line) => {
        const [id, start] = line.split(',');
        return { id: id!, ms: Date.parse(start!) };
      });
    } catch (error) {
      if (attempt === 4) throw error;
      await new Promise((go) => setTimeout(go, 3000 * attempt));
    }
}
const all = new Map<string, number>();
const last = new Date(utc(manifest.since)).toISOString();
for (let y = Number(year); y <= Number(last.slice(0, 4)); y++)
  for (let m = 1; m <= 12; m++) {
    const from = `${y}-${String(m).padStart(2, '0')}-01T00:00:00`,
      to = m === 12 ? `${y + 1}-01-01T00:00:00` : `${y}-${String(m + 1).padStart(2, '0')}-01T00:00:00`;
    if (from > last) break;
    for (const { id, ms } of await pictures(from, to)) all.set(id, ms);
  }
// The archive lists some pictures twice.
const list = [...all].map(([id, ms]) => ({ id, ms })).sort((a, b) => a.ms - b.ms);
console.log(`${list.length} pictures, ${new Date(list[0]!.ms).toISOString().slice(0, 10)} … ${new Date(list.at(-1)!.ms).toISOString().slice(0, 10)}`);

// ---- The passes ----
interface Found {
  id: string;
  pass: number;
  start: string;
  /** Of the exposure with the station in the whole Sun, over 20° and under a dark sky, s from its start. */
  from: number;
  to: number;
  phase: [number, number];
  km: [number, number];
  up: [number, number];
  /** Height of the Moon. */
  moon: number;
  /** By the line of 2005, at the middle. */
  guess: number;
  /** It enters or leaves the shadow while the shutter is open. */
  shadow: boolean;
}
const found: Found[] = [];
let passed = 0;
for (const chunk of manifest.chunks) {
  const from = utc(chunk.start) + 1000,
    to = utc(chunk.end) - 1000;
  if (new Date(to).getUTCFullYear() < Number(year)) continue;
  const bytes = readFileSync(join(folder, chunk.file)),
    orbit = new Orbit(readOrbit(new Uint8Array(bytes).buffer));
  for (const ms of [from, to]) await ephemeris.prepare(instant(ms).tdbSec);
  for (const pass of passes({ orbit, ephemeris, site: PARANAL, above: 20 * DEG }, from, to)) {
    if (!pass.sunlit.length) continue;
    const start = pass.rise?.utcMs ?? from,
      end = pass.set?.utcMs ?? to;
    const first = look(orbit, start);
    if (!first || first.sun > -14) continue;
    passed++;
    for (const { id, ms } of list.filter((p) => p.ms + EXPOSURE > start && p.ms < end)) {
      const good = [],
        begin = Math.max(ms, start);
      let dark = 0;
      for (let at = begin; at <= Math.min(ms + EXPOSURE, end); at += STEP) {
        const q = look(orbit, at);
        if (!q) continue;
        if (q.seen.daylight > 1.5) good.push(q);
        else dark++;
      }
      if (good.length * STEP < 20_000) continue;
      const of = (f: (q: (typeof good)[number]) => number): [number, number] => {
        const v = good.map(f);
        return [Math.round(Math.min(...v) * 10) / 10, Math.round(Math.max(...v) * 10) / 10];
      };
      const middle = good[good.length >> 1]!;
      found.push({
        id, pass: passed, start: new Date(ms).toISOString(), from: (good[0]!.ms - ms) / 1000, to: (good.at(-1)!.ms - ms) / 1000,
        phase: of((q) => q.seen.phaseAngle / DEG), km: of((q) => q.seen.distanceKm), up: of((q) => q.up), moon: Math.round(middle.moon),
        guess: Math.round((-1.9506 + 0.4215 * middle.seen.phaseAngle + 5 * Math.log10(middle.seen.distanceKm / 1000)) * 100) / 100,
        shadow: dark > 0,
      }); // prettier-ignore
    }
  }
}
mkdirSync('lab/iss-light/out', { recursive: true });
writeFileSync('lab/iss-light/out/paranal.json', JSON.stringify(found, null, 1));
const say = (q: Found) =>
  `  ${q.id.slice(7)}  ${q.from.toFixed(0).padStart(4)}–${q.to.toFixed(0).padEnd(4)} s  phase ${q.phase.join('–').padEnd(12)} ${q.km.join('–').padEnd(14)} km  up ${q.up.join('–').padEnd(10)} Moon ${String(q.moon).padStart(4)}  guess ${q.guess.toFixed(2)} ${q.shadow ? 'shadow' : ''}`;
const seen = new Set(found.map((q) => q.pass));
console.log(`${passed} passes over 20° in a dark sky, in sunlight for a time; ${seen.size} of them in ${found.length} pictures for 20 s or more`);
const moonless = found.filter((q) => q.moon < 0);
console.log(`without the Moon: ${new Set(moonless.map((q) => q.pass)).size} passes, ${moonless.length} pictures`);
for (let y = Number(year); y <= 2026; y++) console.log(`  ${y}: ${new Set(found.filter((q) => q.start.startsWith(String(y))).map((q) => q.pass)).size} passes`);
console.log('pictures by phase:');
for (let p = 0; p < 180; p += 10) {
  const n = found.filter((q) => q.phase[0] < p + 10 && q.phase[1] >= p).length;
  if (n) console.log(`  ${p}–${p + 10}°: ${n}`);
}
// For the trial: the new detector, no Moon, high up; the brightest, the middle, the faintest by the line of 2005, and one with the shadow in it.
const trial = moonless.filter((q) => q.start > '2024-01-01' && q.up[0] > 25 && q.to - q.from > 60).sort((a, b) => a.guess - b.guess);
console.log(`for the trial: ${trial.length}`);
for (const q of trial.slice(0, 6)) console.log(say(q));
console.log('  …');
for (const q of trial.slice((trial.length >> 1) - 3, (trial.length >> 1) + 3)) console.log(say(q));
console.log('  …');
for (const q of trial.slice(-6)) console.log(say(q));
console.log('with the shadow in it, the phase small:');
for (const q of trial.filter((t) => t.shadow).sort((a, b) => a.phase[0] - b.phase[0]).slice(0, 6)) console.log(say(q));
