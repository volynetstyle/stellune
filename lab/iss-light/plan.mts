// What there is to measure: every picture of ALPACA with the station in it (PROTOCOL.md), those of MASCOT in the same passes, to which sample each pass
// belongs, and in which order the jobs take them. The weeks of the station's way that are needed are copied beside it, so that no
// later job depends on a branch that is made anew in the meantime.
//
//   node --experimental-transform-types lab/iss-light/plan.mts <folder of data/orbits> <out> <jobs> [short]
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { horizontal, observerFrame, type Site } from '../../src/astro/earth.ts';
import { NAIF } from '../../src/astro/ephemeris.ts';
import { Orbit, readOrbit, type OrbitManifest } from '../../src/astro/orbit.ts';
import { passes } from '../../src/astro/passes.ts';
import { observeSatellite } from '../../src/astro/satellite.ts';
import { instant } from '../../src/astro/time.ts';
import { DEG, mul, sub, type Vec3 } from '../../src/astro/vec.ts';
import { loadEphemeris } from '../../tests/helpers.ts';

const [folder = '', out = '', jobs = '16', short = ''] = process.argv.slice(2);
const FROM = Date.UTC(2023, 0, 1),
  TO = Date.UTC(2027, 0, 1);
const PARANAL: Site = { latitude: -24.6275997, longitude: -70.405098, height: 2648 };
const LEAST_S = 10,
  LEAST_UP = 20,
  DARK = -12;
const TRIAL = ['2024-07-15T10:00:01', '2024-05-05T23:42:37', '2024-06-08T10:13:21', '2024-08-08T10:07:27', '2026-10-30T00:11:52', '2026-12-08T08:25:59'];

export interface Shot {
  id: string;
  camera: 'ALPACA' | 'MASCOT';
  ms: number;
  exposure: number;
  /** Seconds of the exposure with the station 20° up in the whole Sun. */
  lit: number;
  moon: number;
  sun: number;
}
export interface PlannedPass {
  pass: string;
  /** Whole number of the Julian day. */
  night: number;
  window: number;
  trial: boolean;
  sample: 'training' | 'validation';
  /** By whole windows, for the case that the nights leak. */
  second: 'training' | 'validation';
  shots: Shot[];
  job: number;
}

const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as OrbitManifest;
const utc = (tt: number) => {
  const guess = Date.UTC(2000, 0, 1, 12) + tt * 1000 - 69_184;
  return guess - (instant(guess).ttSec - tt) * 1000;
};
const nightOf = (ms: number) => Math.floor(ms / 86_400_000 + 2440587.5);
const ephemeris = loadEphemeris();
function look(orbit: Orbit, ms: number) {
  const t = instant(ms),
    chunk = ephemeris.chunk(t.tdbSec),
    frame = observerFrame(PARANAL, t),
    seen = observeSatellite(orbit, chunk, frame, t),
    earth = chunk.positionInto(NAIF.earth, t.tdbSec, [0, 0, 0]);
  const height = (body: number) => horizontal(mul(frame.gcrsToEnu, sub(chunk.positionInto(body, t.tdbSec, [0, 0, 0]), earth) as Vec3)).elevation / DEG;
  return seen && { daylight: seen.daylight, up: horizontal(seen.direction).elevation / DEG, sun: height(NAIF.sun), moon: height(NAIF.moon) };
}

// ---- The lists of pictures ----
async function ask(query: string): Promise<string[][]> {
  for (let attempt = 1; ; attempt++)
    try {
      const response = await fetch('https://archive.eso.org/tap_obs/sync', {
        method: 'POST',
        body: new URLSearchParams({ REQUEST: 'doQuery', LANG: 'ADQL', FORMAT: 'csv', MAXREC: '50000', QUERY: query }),
        signal: AbortSignal.timeout(90_000),
      });
      const text = await response.text();
      if (!response.ok || !text.startsWith('dp_id')) throw new Error(`${response.status} ${text.slice(0, 200)}`);
      const rows = text.trim().split('\n').slice(1).map((line) => line.trim().split(','));
      if (rows.length >= 50000) throw new Error('The list is cut off');
      return rows;
    } catch (error) {
      console.log(`the archive, try ${attempt}: ${String(error)}`);
      if (attempt === 6) throw error;
      await new Promise((go) => setTimeout(go, 5000 * 2 ** attempt));
    }
}
const list: Record<Shot['camera'], { id: string; ms: number; exposure: number }[]> = { ALPACA: [], MASCOT: [] };
for (const camera of ['ALPACA', 'MASCOT'] as const) {
  const all = new Map<string, { id: string; ms: number; exposure: number }>();
  for (let y = 2023; y <= 2026; y++)
    for (let m = 0; m < 12; m++) {
      const [a, b] = [Date.UTC(y, m, 1), Date.UTC(y, m + 1, 1)].map((ms) => new Date(ms).toISOString().slice(0, 19));
      for (const [id, start, exposure] of await ask(`select dp_id, exp_start, exposure from dbo.raw where instrument = '${camera}' and exp_start between '${a}' and '${b}'`))
        all.set(id!, { id: id!, ms: Date.parse(start!), exposure: Number(exposure) });
    }
  list[camera] = [...all.values()].filter((p) => p.ms >= FROM && p.ms < TO).sort((a, b) => a.ms - b.ms);
  console.log(`${camera}: ${list[camera].length} pictures`);
}
/** Those with their shutter open between two times. */
function between(camera: Shot['camera'], from: number, to: number) {
  const all = list[camera];
  let lo = 0,
    hi = all.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (all[mid]!.ms < from - 130_000) lo = mid + 1;
    else hi = mid;
  }
  const found = [];
  for (let k = lo; k < all.length && all[k]!.ms < to; k++) if (all[k]!.ms + all[k]!.exposure * 1000 > from) found.push(all[k]!);
  return found;
}

// ---- The passes ----
const planned: PlannedPass[] = [],
  left: { pass: string; picture: string; reason: string }[] = [],
  weeks = new Set<string>();
let over = 0;
for (const chunk of manifest.chunks) {
  const from = Math.max(FROM, utc(chunk.start) + 1000),
    to = Math.min(TO, utc(chunk.end) - 1000);
  if (to <= from) continue;
  const orbit = new Orbit(readOrbit(new Uint8Array(readFileSync(join(folder, chunk.file))).buffer));
  for (const ms of [from, to]) await ephemeris.prepare(instant(ms).tdbSec);
  for (const pass of passes({ orbit, ephemeris, site: PARANAL, above: LEAST_UP * DEG }, from, to)) {
    const start = pass.rise?.utcMs ?? from,
      end = pass.set?.utcMs ?? to,
      name = new Date(start).toISOString().slice(0, 16);
    const middle = look(orbit, (start + end) / 2);
    // By day there are no pictures and nothing to tell.
    if (!middle || middle.sun > -6) continue;
    over++;
    if (!pass.sunlit.length) {
      left.push({ pass: name, picture: '', reason: 'in the shadow of the Earth' });
      continue;
    }
    const shots: Shot[] = [];
    const take = (camera: Shot['camera']) => {
      for (const { id, ms, exposure } of between(camera, start, end)) {
        let lit = 0,
          sun = -90,
          moon = -90;
        for (let at = Math.max(ms, start); at <= Math.min(ms + exposure * 1000, end); at += 1000) {
          const q = look(orbit, at);
          if (!q) continue;
          sun = Math.max(sun, q.sun);
          moon = Math.max(moon, q.moon);
          if (q.daylight > 1.5 && q.up > LEAST_UP) lit++;
        }
        const shot = { id, camera, ms, exposure, lit, moon: Math.round(moon * 10) / 10, sun: Math.round(sun * 10) / 10 };
        if (sun >= DARK) left.push({ pass: name, picture: id, reason: `the Sun only ${(-sun).toFixed(1)}° under the horizon` });
        else if (lit < Math.min(LEAST_S, 0.6 * exposure)) left.push({ pass: name, picture: id, reason: `in the whole Sun for ${lit} s only` });
        else shots.push(shot);
      }
    };
    const before = left.length;
    take('ALPACA');
    if (!shots.length) {
      if (left.length === before) left.push({ pass: name, picture: '', reason: 'no picture of ALPACA at that time' });
      continue;
    }
    take('MASCOT');
    weeks.add(chunk.file);
    planned.push({ pass: name, night: nightOf((start + end) / 2), window: 0, trial: shots.some((s) => TRIAL.some((t) => s.id.includes(t))), sample: 'training', second: 'training', shots, job: 0 });
  }
}
// A pass at the joint of two weeks would come twice.
planned.sort((a, b) => a.shots[0]!.ms - b.shots[0]!.ms);
{
  const seen = new Set<string>();
  for (const p of planned) p.shots = p.shots.filter((s) => !seen.has(s.id) && seen.add(s.id));
  for (let i = planned.length - 1; i >= 0; i--) if (!planned[i]!.shots.some((s) => s.camera === 'ALPACA')) planned.splice(i, 1);
}

// ---- The samples ----
const trialNights = new Set(planned.filter((p) => p.trial).map((p) => p.night));
let window = 0,
  last = -1e9;
for (const p of planned) {
  if (p.night - last >= 10) window++;
  last = p.night;
  p.window = window;
  p.sample = trialNights.has(p.night) || p.night % 2 === 0 ? 'training' : 'validation';
}
const trialWindows = new Set(planned.filter((p) => p.trial).map((p) => p.window));
let turn = 0;
const side = new Map<number, 'training' | 'validation'>();
for (let w = 1; w <= window; w++) side.set(w, trialWindows.has(w) ? 'training' : turn++ % 2 ? 'training' : 'validation');
for (const p of planned) p.second = side.get(p.window)!;
// Nothing of a night may be in both.
const sides = new Map<number, string>();
for (const p of planned) {
  if ((sides.get(p.night) ?? p.sample) !== p.sample) throw Error(`The night ${p.night} is in both samples`);
  sides.set(p.night, p.sample);
}

// ---- The tries: training nights only. Three of 2023, three under the Moon, three without, and the trial's pass that MASCOT has as well. ----
let chosen = planned;
if (short) {
  const t = planned.filter((p) => p.sample === 'training'),
    alpaca = (p: PlannedPass) => p.shots.filter((s) => s.camera === 'ALPACA'),
    high = (p: PlannedPass) => alpaca(p).some((s) => s.moon > 15),
    none = (p: PlannedPass) => alpaca(p).every((s) => s.moon < 0),
    in2023 = (p: PlannedPass) => p.shots[0]!.ms < Date.UTC(2024, 0, 1);
  const some = (v: PlannedPass[]) => [0.2, 0.5, 0.8].map((q) => v[Math.floor(q * v.length)]);
  chosen = [...new Set([t.find((p) => p.trial && p.pass.startsWith('2024-06-08')), ...some(t.filter((p) => none(p) && in2023(p))), ...some(t.filter((p) => high(p))), ...some(t.filter((p) => none(p) && !p.trial && !in2023(p)))])].filter((p) => p !== undefined);
}

// ---- The jobs: whole passes, each to the one with the least to do. ----
const load = new Array<number>(Math.min(Number(jobs), chosen.length)).fill(0);
for (const p of chosen) {
  const k = load.indexOf(Math.min(...load));
  p.job = k;
  load[k]! += p.shots.reduce((a, s) => a + (s.camera === 'ALPACA' ? 1 : 0.2), 0);
}

mkdirSync(join(out, 'orbits'), { recursive: true });
const kept = manifest.chunks.filter((c) => weeks.has(c.file));
for (const c of kept) copyFileSync(join(folder, c.file), join(out, 'orbits', c.file));
writeFileSync(join(out, 'orbits/manifest.json'), JSON.stringify({ ...manifest, chunks: kept }));
// All of it, for the rehearsal of the report.
mkdirSync(join(out, 'all'), { recursive: true });
writeFileSync(join(out, 'all/plan.json'), JSON.stringify({ short: false, from: new Date(FROM).toISOString(), to: new Date(TO).toISOString(), over, passes: planned, left }));
writeFileSync(join(out, 'plan.json'), JSON.stringify({ short: !!short, made: new Date().toISOString(), from: new Date(FROM).toISOString(), to: new Date(TO).toISOString(), orbits: manifest.published, over, passes: chosen, left }, null, 1));
const count = (v: PlannedPass[], camera: string) => v.reduce((a, p) => a + p.shots.filter((s) => s.camera === camera).length, 0);
console.log(`${over} passes over ${LEAST_UP}° with the Sun lower than −6°; ${planned.length} with the station on ${count(planned, 'ALPACA')} pictures of ALPACA and ${count(planned, 'MASCOT')} of MASCOT, in ${window} windows`);
for (const key of ['sample', 'second'] as const)
  for (const s of ['training', 'validation'] as const) {
    const v = planned.filter((p) => p[key] === s);
    console.log(`  ${key === 'sample' ? 'by nights ' : 'by windows'} ${s}: ${v.length} passes, ${count(v, 'ALPACA')} pictures, ${new Set(v.map((p) => p.night)).size} nights, ${new Set(v.map((p) => p.window)).size} windows`);
  }
const reasons = new Map<string, number>();
for (const l of left) reasons.set(l.reason.replace(/[\d.]+/g, 'n'), (reasons.get(l.reason.replace(/[\d.]+/g, 'n')) ?? 0) + 1);
for (const [r, n] of reasons) console.log(`  not taken, ${r}: ${n}`);
console.log(`this run: ${chosen.length} passes, ${count(chosen, 'ALPACA')} + ${count(chosen, 'MASCOT')} pictures in ${load.length} jobs`);
console.log(`jobs=${JSON.stringify(load.map((_, k) => k))}`);
