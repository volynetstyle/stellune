// From the files of all jobs to the tables, figures and the verdict of PROTOCOL.md. Nobody is asked anything on the way.
//
//   node --experimental-transform-types lab/iss-light/report.mts <folder of plan.mts> <results> <out>
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { PlannedPass, Shot } from './plan.mts';
import sharp from 'sharp';
import { chart, type Mark } from './chart.mts';
import { fit, groups, law, LAWS, leak, learning, mean, median, offs, quantile, random, sd, study, type Sample, type Score, type Study } from './study.mts';

const [planned = '', results = '', out = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const plan = JSON.parse(readFileSync(join(planned, 'plan.json'), 'utf8')) as {
  short: boolean;
  from: string;
  to: string;
  over: number;
  passes: PlannedPass[];
  left: { pass: string; picture: string; reason: string }[];
};
// A try has no validation nights. So that the whole way is gone, its passes take turns, and what comes out is marked.
if (plan.short) plan.passes.forEach((p, i) => ((p.sample = i % 2 ? 'validation' : 'training'), (p.second = i % 3 ? 'training' : 'validation'), (p.window = i)));

interface Second {
  t: number;
  utc: number;
  phase: number;
  km: number;
  up: number;
  daylight: number;
  v: number | null;
  wide: number | null;
  error: number | null;
  at1000: number;
  peak: number;
  hidden: number;
  sunX: number;
  sunY: number;
  sunZ: number;
  eyeX: number;
  eyeY: number;
  eyeZ: number;
}
interface Held {
  n: number;
  mean?: number;
  rms?: number;
  far?: number;
}
interface Result {
  status: 'measured' | 'not measured' | 'not fetched';
  id: string;
  reason?: string;
  source?: { bytes: number; sha256: string };
  found: boolean;
  age: number;
  width: number;
  exposure: number;
  place: { off: number; pieces: number; drift: number };
  edges: { opens?: { off: number; wrong: number; of: number }; closes?: { off: number; wrong: number; of: number } };
  matched: number;
  stars: { full: number; all: number; clean: number; fitted: number; held: Held; near: Held; slope: { value: number | null; error: number | null }; growth: number; missed: [number, number] };
  lost: [number, number];
  colour: [number, number];
  seconds: Second[];
}
const files = new Map<string, string>();
const walk = (d: string) => {
  if (!existsSync(d)) return;
  for (const e of readdirSync(d, { withFileTypes: true }))
    if (e.isDirectory()) walk(join(d, e.name));
    else if (e.name.endsWith('.json')) {
      const had = files.get(e.name);
      // The second round may have got what the first could not fetch.
      if (!had || readFileSync(had, 'utf8').startsWith('{"status":"not fetched"')) files.set(e.name, join(d, e.name));
    }
};
walk(results);
const resultOf = (s: Shot) => {
  const f = files.get(`${s.id.replaceAll(':', '-')}.json`);
  return f ? (JSON.parse(readFileSync(f, 'utf8')) as Result) : undefined;
};

// ---- The gates of a picture ----
type Good = Second & { v: number; wide: number; error: number };
interface Picture {
  p: PlannedPass;
  s: Shot;
  r: Result;
  good: Good[];
  /** Over 1.5 radii, whatever is beside them. */
  lit: Good[];
  spoilt: number;
  full: number;
  widening: number;
  /** More than 1 % of it is full. */
  overfull: boolean;
  clock?: number;
  /** How long the shutter was open by the trail, over what the picture says. */
  longer?: number;
}
const excluded: { pass: string; picture: string; camera: string; gate: string; reason: string }[] = [];
function judge(p: PlannedPass, s: Shot): Picture | undefined {
  const r = resultOf(s),
    mascot = s.camera === 'MASCOT',
    no = (gate: string, reason: string) => void excluded.push({ pass: p.pass, picture: s.id, camera: s.camera, gate, reason });
  if (!r) return no('work', 'no result: its job did not come to it');
  if (r.status !== 'measured') return no(r.status === 'not fetched' ? 'work' : 'sky', r.reason ?? '');
  const held = r.stars.held;
  if (r.matched < (mascot ? 10 : 60)) return no('sky', `only ${r.matched} stars are where the sky should have them: cloud, dawn or another fault`);
  if (!mascot && (r.stars.fitted < 30 || held.n < 15)) return no('Q3', `${r.stars.fitted} stars in the fit, ${held.n} held out`);
  if (!held.n || !(held.rms! <= (mascot ? 0.25 : 0.15))) return no('Q3', `the stars scatter by ${held.rms} mag`);
  const slope = r.stars.slope;
  if (!mascot && !(Math.abs(slope.value ?? NaN) <= Math.max(0.02, 2 * (slope.error ?? 0)))) return no('Q3', `a slope of ${slope.value} ± ${slope.error} mag per mag`);
  if (!r.found) return no('trail', 'the stars are good and the station is not seen');
  if (!(typeof r.place.off === 'number' && Math.abs(r.place.off) <= 0.2)) return no('Q1', `the trail is ${r.place.off}° beside its line`);
  const sharp = (e?: { off: number; wrong: number; of: number }) => (e && e.wrong <= 0.15 * e.of ? e.off : undefined),
    opens = sharp(r.edges.opens),
    closes = sharp(r.edges.closes),
    ends = [opens, closes].filter((v) => v !== undefined);
  const clock = ends.length && (ends.length < 2 || Math.abs(ends[0]! - ends[1]!) <= 1) ? mean(ends) : undefined;
  const from = opens === undefined ? 5 : opens + 1,
    to = r.exposure + (closes === undefined ? -5 : closes - 1),
    all = r.seconds.filter((q): q is Good => q.v !== null && q.wide !== null && q.error !== null && q.t > from && q.t < to && q.up > 20);
  const sunny = all.filter((q) => q.daylight > 4);
  if (sunny.length < (mascot ? 1 : 10)) return no('Q5', `${sunny.length} s measured with the Sun 4 radii over the limb`);
  const widening = median(sunny.map((q) => q.wide - q.v)),
    limit = mascot ? 0.15 : 0.06,
    full = sunny.filter((q) => q.peak > r.stars.full).length,
    bad = sunny.filter((q) => Math.abs(q.wide - q.v - widening) > limit).length;
  const overfull = full > 0.01 * sunny.length;
  if (!mascot && Math.abs(widening) > 0.05) return no('Q4', `sums half as wide again change it by ${widening.toFixed(3)} mag`);
  if (!mascot && bad > 0.3 * sunny.length) return no('Q4', `${bad} of ${sunny.length} seconds have something beside them`);
  const clean = (q: Good) => Math.abs(q.wide - q.v - widening) <= limit && (overfull || q.peak <= r.stars.full) && q.error < 0.1;
  const good = all.filter((q) => q.daylight > 6 && clean(q));
  // The edge of the shadow is faint, where the rule for neighbours would only see noise.
  const lit = all.filter((q) => q.daylight > -1.5 && q.error < 0.15 && (q.daylight < 3 || clean(q)));
  if (good.length < (mascot ? 1 : 10) && !lit.some((q) => q.daylight < 6)) return no('Q5', `${good.length} good seconds`);
  if (overfull) no('Q2', `${full} of ${sunny.length} seconds are full: brighter than ${Math.min(...sunny.map((q) => q.at1000)).toFixed(2)} at 1000 km`);
  return { p, s, r, good, lit, spoilt: bad, full, widening, overfull, ...(clock === undefined ? {} : { clock }), ...(opens === undefined || closes === undefined ? {} : { longer: (r.exposure + closes - opens) / r.exposure }) };
}
const whole: Picture[] = [],
  other: Picture[] = [];
for (const p of plan.passes)
  for (const s of p.shots) {
    const q = judge(p, s);
    if (q && (s.camera === 'ALPACA' || !q.overfull)) (s.camera === 'ALPACA' ? whole : other).push(q);
  }

// A detector that fills up on the brightest passes would leave the law the faint ones. So it is left out as a whole, by its kind and not by how bright
// a pass was, where more than 2 % of its pictures are full.
const pictures = whole.filter((q) => !q.overfull),
  detectors = [...groups(whole, (q) => q.r.width)].map(([width, v]) => ({ width, pictures: v.length, full: v.filter((q) => q.overfull).length, passes: new Set(v.map((q) => q.p.pass)).size, out: v.filter((q) => q.overfull).length > 0.02 * v.length })),
  barred = new Set(detectors.filter((d) => d.out).map((d) => d.width));

// ---- Samples of 10 s ----
const yearOf = (ms: number) => 1970 + ms / (365.2425 * 86_400_000);
const every: (Sample & { utc: number; n: number; held: number; width: number; overfull: boolean })[] = [];
for (const { p, s, r, good, overfull } of whole) {
  if (good.length < 10) continue;
  for (const [ten, v] of groups(good, (q) => Math.floor(q.utc / 10))) {
    if (v.length < 5) continue;
    const of = (f: (q: Good) => number) => median(v.map(f));
    every.push({
      pass: p.pass, night: p.night, window: p.window, sample: p.sample, second: p.second, picture: s.id, width: r.width, overfull, utc: ten * 10 + 5, n: v.length, held: r.stars.held.rms!,
      phase: (of((q) => q.phase) * Math.PI) / 180, km: of((q) => q.km), up: of((q) => q.up), m: of((q) => q.at1000),
      sun: [of((q) => q.sunX), of((q) => q.sunY), of((q) => q.sunZ)], eye: [of((q) => q.eyeX), of((q) => q.eyeY), of((q) => q.eyeZ)],
      year: yearOf(s.ms), moon: s.moon,
    }); // prettier-ignore
  }
}
/** Those that the law is made and tested with. */
const samples = every.filter((x) => !x.overfull && !barred.has(x.width));
const both = (v: readonly Sample[]) => ['training', 'validation'].every((s) => new Set(v.filter((x) => x.sample === s).map((x) => x.pass)).size >= 2);

// ---- The two cameras ----
const cameras: { pass: string; night: number; places: number; difference: number; shutter: number; phase: number; up: number }[] = [];
for (const [pass, v] of groups(other, (q) => q.p.pass)) {
  const ours = pictures.filter((q) => q.p.pass === pass).flatMap((q) => q.good),
    d: { d: number; phase: number; up: number }[] = [];
  for (const q of v.flatMap((x) => x.good)) {
    const near = ours.filter((o) => Math.abs(o.utc - q.utc) <= 2.5);
    if (near.length >= 3) d.push({ d: q.at1000 - median(near.map((o) => o.at1000)), phase: q.phase, up: q.up });
  }
  if (d.length) cameras.push({ pass, night: v[0]!.p.night, places: d.length, difference: median(d.map((x) => x.d)), shutter: median(v.flatMap((x) => (x.longer === undefined ? [] : [2.5 * Math.log10(x.longer)]))), phase: median(d.map((x) => x.phase)), up: median(d.map((x) => x.up)) });
}

// ---- What is written in any case ----
const csv = (name: string, rows: readonly object[], zip = false) => {
  const keys = Object.keys(rows[0] ?? { empty: '' }),
    cell = (v: unknown) => (typeof v === 'number' ? (Number.isFinite(v) ? String(Number(v.toFixed(4))) : '') : /[",\n]/.test(String(v ?? '')) ? `"${String(v).replaceAll('"', '""')}"` : String(v ?? ''));
  const text = [keys.join(','), ...rows.map((r) => keys.map((k) => cell((r as Record<string, unknown>)[k])).join(','))].join('\n') + '\n';
  writeFileSync(join(out, name), zip ? gzipSync(text, { level: 9 }) : text);
};
const iso = (s: number) => new Date(s * 1000).toISOString().slice(0, 19);
const link = (id: string) => `https://archive.eso.org/dataset/${id}`;
csv('pictures.csv', [...whole, ...other].map((q) => ({
  picture: q.s.id, camera: q.s.camera, width: q.r.width, pass: q.p.pass, sample: q.p.sample, good_s: q.good.length, spoilt_s: q.spoilt, full_s: q.full, clock_s: q.clock, shutter_over: q.longer, off_deg: q.r.place.off,
  stars: q.r.stars.fitted, held: q.r.stars.held.n, held_rms: q.r.stars.held.rms, near: q.r.stars.near.n, near_mean: q.r.stars.near.mean, slope: q.r.stars.slope.value, widening: q.widening,
  lost_30: q.r.lost[0], lost_60: q.r.lost[1], colour_bluer: q.r.colour[0], colour_redder: q.r.colour[1], sun: q.s.sun, moon: q.s.moon, way_age_h: q.r.age, sha256: q.r.source?.sha256, data: link(q.s.id),
}))); // prettier-ignore
csv('excluded.csv', [...excluded.map((e) => ({ ...e })), ...plan.left.map((l) => ({ pass: l.pass, picture: l.picture, camera: '', gate: 'plan', reason: l.reason }))]);
csv('cameras.csv', cameras);
csv('samples.csv', every.map((x) => ({ utc: iso(x.utc), pass: x.pass, picture: x.picture, sample: x.sample, second_split: x.second, night: x.night, window: x.window, phase_deg: (x.phase * 180) / Math.PI, km: x.km, up_deg: x.up, v: x.m + 5 * Math.log10(x.km / 1000), v_1000km: x.m, in_law: x.overfull || barred.has(x.width) ? 0 : 1, full: x.overfull ? 1 : 0, seconds: x.n, stars_rms: x.held, sun_fwd: x.sun[0], sun_side: x.sun[1], sun_up: x.sun[2], eye_fwd: x.eye[0], eye_side: x.eye[1], eye_up: x.eye[2], moon: x.moon }))); // prettier-ignore
csv('seconds.csv.gz', [...whole, ...other].flatMap((q) => {
  const good = new Set<Second>(q.good);
  return q.r.seconds.map((x) => ({ picture: q.s.id, utc: new Date(x.utc * 1000).toISOString().slice(0, 21), phase: x.phase, km: x.km, up: x.up, daylight: x.daylight, v: x.v, error: x.error, wide: x.wide, at1000: x.at1000, peak: x.peak, hidden: x.hidden, good: good.has(x) ? 1 : 0 }));
}), true); // prettier-ignore

const f2 = (x: number | undefined, d = 2) => (x === undefined || !Number.isFinite(x) ? '–' : (x < 0 ? '−' : '') + Math.abs(x).toFixed(d));
const signed = (x: number, d = 2) => (x >= 0 ? '+' : '') + f2(x, d);
const pc = (x: number | undefined) => (x === undefined || !Number.isFinite(x) ? '–' : `${Math.round(100 * x)} %`);
const rows = (head: string[], body: (string | number)[][]) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...body.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const text: string[] = [];
const say = (...s: string[]) => text.push(...s, '');
const commit = (process.env.GITHUB_SHA ?? '').slice(0, 8),
  run = process.env.GITHUB_RUN_ID;
say(
  '# The brightness of the station on ALPACA’s pictures: what came out',
  ...(plan.short ? ['', '**A try of the program on a few training passes that are parted at will. No number here answers anything.**'] : []),
);
const inPlan = (c: string) => plan.passes.reduce((a, p) => a + p.shots.filter((s) => s.camera === c).length, 0);
const gates = groups(excluded.filter((e) => e.camera === 'ALPACA'), (e) => e.gate); // prettier-ignore
say(
  `Made by [report.mts](../report.mts)${run ? ` in run [${run}](https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${run})` : ''} at ${commit || 'an unknown commit'}, by the rules of [PROTOCOL.md](../PROTOCOL.md). Nothing in it was written by hand.`,
);
const where = text.length;

// ---- The study ----
let verdict = { end: 'Not enough', why: 'fewer than two passes in a sample' },
  numbers: object = {};
if (both(samples)) {
  const tie = leak(samples),
    leaks = tie.p < 0.05,
    byNights = study(samples, 'sample'),
    windowsToo = ['training', 'validation'].every((s) => samples.some((x) => x.second === s)),
    byWindows = windowsToo ? study(samples, 'second') : undefined,
    main = leaks && byWindows ? byWindows : byNights,
    e = main.entries.get(main.chosen)!,
    full = fit(e.fit.law, samples);

  // ---- Errors, held apart ----
  const nightly = (v: { night: number; value: number }[]) => {
    const nights = [...groups(v, (q) => q.night).values()],
      roll = random(4),
      means = Array.from({ length: 4000 }, () => mean(nights.map(() => nights[Math.floor(roll() * nights.length)]!).flatMap((g) => g.map((q) => q.value)))); // prettier-ignore
    return [quantile(means, 0.025), quantile(means, 0.975)] as const;
  };
  const camera = { passes: cameras.length, mean: cameras.length ? mean(cameras.map((c) => c.difference)) : NaN, sd: cameras.length > 1 ? sd(cameras.map((c) => c.difference)) : NaN, range: cameras.length ? nightly(cameras.map((c) => ({ night: c.night, value: c.difference }))) : ([NaN, NaN] as const) };
  const line = fit(law('P'), samples),
    jumps: number[] = [];
  const rest = (q: Good) => q.at1000 - line.p[0]! - line.p[1]! * ((q.phase * Math.PI) / 180 - Math.PI / 2);
  for (const v of groups(pictures, (q) => q.p.pass).values()) {
    const s = [...v].sort((a, b) => a.s.ms - b.s.ms);
    for (let i = 1; i < s.length; i++) {
      const [a, b] = [s[i - 1]!.good, s[i]!.good];
      if (a.length < 10 || b.length < 10 || b[0]!.utc - a.at(-1)!.utc > 60) continue;
      jumps.push(median(b.slice(0, 10).map(rest)) - median(a.slice(-10).map(rest)));
    }
  }
  const used = pictures.filter((q) => q.good.length >= 10),
    near = used.filter((q) => q.r.stars.near.n >= 4).map((q) => Math.abs(q.r.stars.near.mean!)),
    clocks = used.flatMap((q) => (q.clock === undefined ? [] : [q.clock])),
    step = (1.4826 * median(jumps.map(Math.abs))) / Math.SQRT2,
    station = Math.sqrt(Math.max(0, line.between ** 2 - (Number.isFinite(step) ? step : 0) ** 2));

  // ---- The shadow ----
  const halfStep = (x: number) => Math.round(x * 2) / 2;
  const falls: { pass: string; night: number; side: string; daylight: number; fall: number; n: number }[] = [];
  for (const v of groups(pictures, (q) => q.p.pass).values()) {
    const off = rest;
    const whole = v.flatMap((q) => q.good).filter((q) => q.daylight < 10);
    if (whole.length < 5) continue;
    const level = median(whole.map(off));
    for (const [d, g] of groups(v.flatMap((q) => q.lit).filter((q) => q.daylight <= 6.25 && q.daylight > -1.25), (q) => halfStep(q.daylight))) falls.push({ pass: v[0]!.p.pass, night: v[0]!.p.night, side: v[0]!.p[main.split], daylight: d, fall: median(g.map(off)) - level, n: g.length }); // prettier-ignore
  }
  const disc = (h: number) => (h >= 1 ? 1 : h <= -1 ? 0 : (Math.PI - Math.acos(h) + h * Math.sqrt(1 - h * h)) / Math.PI);
  const shadow = Array.from({ length: 15 }, (_, k) => 6 - k / 2).map((d) => {
    const of = (side: string) => falls.filter((f) => f.daylight === d && f.side === side).map((f) => f.fall),
      t = of('training'),
      v = of('validation');
    return { daylight: d, training: t.length, curve: t.length >= 4 ? median(t) : NaN, low: quantile(t, 0.16), high: quantile(t, 0.84), validation: v.length, told: v.length ? median(v) : NaN, solid: -2.5 * Math.log10(disc(d)) };
  });
  const curve = new Map(shadow.map((s) => [s.daylight, s.curve])),
    tested = falls.filter((f) => f.side === 'validation' && f.daylight >= 1 && Number.isFinite(curve.get(f.daylight)!)),
    testPasses = [...groups(tested, (f) => f.pass).values()],
    shadowRms = testPasses.length ? Math.sqrt(mean(testPasses.map((g) => mean(g.map((f) => (f.fall - curve.get(f.daylight)!) ** 2))))) : NaN,
    shadowHolds = testPasses.length >= 8 && shadowRms <= 0.3;
  csv('shadow.csv', shadow);

  // ---- Flashes ----
  const flashes: { utc: string; pass: string; picture: string; phase: number; size: number; v: number; v_1000km: number; seconds: number }[] = [],
    dips: number[] = [],
    watched = new Map<string, { night: number; minutes: number; flashes: number }>();
  for (const q of used) {
    const w = watched.get(q.p.pass) ?? { night: q.p.night, minutes: 0, flashes: 0 };
    watched.set(q.p.pass, w);
    w.minutes += q.good.length / 60;
    const size = q.good.map((x) => {
      const about = q.good.filter((o) => Math.abs(o.t - x.t) <= 10 && Math.abs(o.t - x.t) >= 2);
      return about.length >= 8 ? median(about.map((o) => o.at1000)) - x.at1000 : 0;
    });
    for (let i = 0; i < size.length; i++) {
      if (size[i]! <= -0.5) dips.push(size[i]!);
      if (size[i]! < 0.5) continue;
      let j = i;
      while (j + 1 < size.length && size[j + 1]! >= 0.5 && q.good[j + 1]!.t - q.good[j]!.t < 1.5) j++;
      let k = i;
      for (let m = i; m <= j; m++) if (size[m]! > size[k]!) k = m;
      const top = q.good[k]!;
      flashes.push({ utc: iso(top.utc), pass: q.p.pass, picture: q.s.id, phase: top.phase, size: size[k]!, v: top.v, v_1000km: top.at1000, seconds: j - i + 1 });
      w.flashes++;
      i = j;
    }
  }
  csv('flashes.csv', flashes);
  const minutes = [...watched.values()].reduce((a, w) => a + w.minutes, 0),
    rate = flashes.length / minutes,
    rates = (() => {
      const nights = [...groups([...watched.values()], (w) => w.night).values()].map((g) => ({ n: g.reduce((a, w) => a + w.flashes, 0), m: g.reduce((a, w) => a + w.minutes, 0) })),
        roll = random(9);
      const r = Array.from({ length: 4000 }, () => {
        let n = 0,
          m = 0;
        for (let i = 0; i < nights.length; i++) {
          const g = nights[Math.floor(roll() * nights.length)]!;
          n += g.n;
          m += g.m;
        }
        return n / m;
      });
      return [quantile(r, 0.025), quantile(r, 0.975)] as const;
    })();

  // ---- The criteria ----
  const s = main.final,
    c1 = [main.training, main.validation].every((v) => v.passes >= 25 && v.windows >= 8),
    criteria = [
      { key: 'C1', what: '25 passes and 8 windows in each sample', is: `${main.training.passes} in ${main.training.windows} and ${main.validation.passes} in ${main.validation.windows}`, holds: c1 },
      { key: 'C2', what: 'bias within ± 0.20 mag', is: `${signed(s.bias)} (${signed(s.biasFrom)} … ${signed(s.biasTo)})`, holds: Math.abs(s.bias) <= 0.2 },
      { key: 'C3', what: '68 % hold 58–78 %, 95 % hold 90 % or more', is: `${pc(s.in68)} (${pc(s.in68From)} … ${pc(s.in68To)}) and ${pc(s.in95)}`, holds: s.in68 >= 0.58 && s.in68 <= 0.78 && s.in95 >= 0.9 },
      { key: 'C4', what: '68 % interval ± 0.7 mag at most', is: `± ${f2(main.half)}`, holds: main.half <= 0.7 },
      { key: 'C5', what: 'MASCOT less ALPACA within ± 0.20 mag, 5 passes', is: `${signed(camera.mean)} (${signed(camera.range[0])} … ${signed(camera.range[1])}) on ${camera.passes}`, holds: camera.passes >= 5 && Math.abs(camera.mean) <= 0.2 },
      { key: 'C6', what: 'the law beats distance alone', is: main.chosen === 'D' ? 'it does not' : `${main.chosen}, by ${pc(1 - s.crps / main.entries.get('D')!.validation.crps)}`, holds: main.chosen !== 'D' },
      { key: 'C7', what: 'a range of phase with 8 passes and a bias within ± 0.35 mag', is: main.range ? `${main.range[0]}°–${main.range[1]}°` : 'none', holds: !!main.range },
    ];
  const missed = criteria.filter((c) => !c.holds).map((c) => c.key);
  verdict = !c1
    ? { end: 'Not enough', why: 'C1 fails' }
    : missed.length
      ? { end: 'An estimate, no more', why: `${missed.join(', ')} ${missed.length > 1 ? 'fail' : 'fails'}` }
      : { end: 'Measured law', why: 'C1 to C7 hold' };

  say(`## The end: **${verdict.end}**`, '', `${verdict.why}.`);
  const names = ['a', 'b', 'c', 'd', 'e'],
    lawText = (key: string, p: readonly number[]) =>
      key === 'D' ? `V₁₀₀₀ = ${f2(p[0])}`
      : key === 'P' ? `V₁₀₀₀ = ${f2(p[0])} + ${f2((p[1]! * Math.PI) / 180, 4)} (φ[°] − 90)`
      : `${LAWS.find((l) => l.key === key)!.name}: ${p.map((v, i) => `${names[i]} = ${f2(v, 3)}`).join(', ')}`; // prettier-ignore
  say(
    `- The law that was chosen on training nights and confirmed on the others: **${law(main.chosen).name}**. ${lawText(main.chosen, e.fit.p)}, and V = V₁₀₀₀ + 5 log₁₀(d / 1000 km).`,
    `- On passes that took no part it is off by ${f2(s.rms)} mag r.m.s.; the bias is ${signed(s.bias)} mag. Its 68 % interval (${main.told.text}) held ${pc(s.in68)} of them, that of 95 % held ${pc(s.in95)}.`,
    `- The same law from both samples together: ${lawText(main.chosen, full.p)}. It was tested nowhere.`,
  );
  const recommend = plan.short ? 'None: this is a try.'
    : verdict.end === 'Measured law' ? `Take the law into Stellune for phases of ${main.range![0]}° to ${main.range![1]}° and heights over 20°, with its intervals of 68 and 95 % told on the card and not hidden in one number; outside that range go on saying that it is not known. Carry the ${f2(Math.abs(camera.mean))} mag between the cameras as an error of the level. This is for the user to decide, and nothing was merged.`
    : verdict.end === 'Not enough' ? 'Do not take it into Stellune. The estimate on the card stays an estimate.'
    : `Do not call it measured. ${main.entries.get('E6')!.validation.crps > s.crps ? `The law found here does better on the validation than the present estimate (CRPS ${f2(s.crps, 3)} against ${f2(main.entries.get('E6')!.validation.crps, 3)}) and may replace its numbers, with the word “estimate” left where it is` : 'The present estimate does no worse on the validation and may stay as it is, called an estimate'}. What failed: ${missed.join(', ')}.`; // prettier-ignore
  say('## Recommendation', '', recommend);
  say('## The criteria', '', rows(['', 'Criterion', 'Found', ''], criteria.map((c) => [c.key, c.what, c.is, c.holds ? 'holds' : '**fails**'])));

  const all = (S: Study) => rows(['Law', 'Free', 'Training CRPS', 'Validation CRPS', 'r.m.s.', 'Bias (95 %)', 'in 68 %', 'in 95 %'], LAWS.map((l) => {
    const q = S.entries.get(l.key)!,
      v = q.validation;
    return [`${l.key === S.chosen ? '**' : ''}${l.key} ${l.name}${l.key === S.chosen ? '**' : ''}`, l.free, f2(q.learnt, 3), f2(v.crps, 3), f2(v.rms), `${signed(v.bias)} (${signed(v.biasFrom)} … ${signed(v.biasTo)})`, pc(v.in68), pc(v.in95)];
  })); // prettier-ignore
  const climbs = (S: Study) => rows(['From', 'To', 'CRPS in training', 'Gain on validation', 'Difference, 95 %', ''], [...S.steps, ...S.shapes].map((q) => [q.from, q.to, signed(q.training, 4), `${f2(100 * q.gain, 1)} %`, `${signed(q.differenceFrom, 4)} … ${signed(q.differenceTo, 4)}`, q.taken ? '**taken**' : 'not taken'])); // prettier-ignore
  const size = (v: Study['training']) => `${v.passes} passes in ${v.nights} nights and ${v.windows} windows, ${v.samples} samples`;
  say('## Two samples', '', `- Training: ${size(main.training)}.`, `- Validation: ${size(main.validation)}.`,
    `- Leak: the residuals of ${tie.pairs} pairs of passes one night apart go together by ${f2(tie.together)} (p = ${f2(tie.p, 4)}). ${leaks ? '**The nights leak.** As the protocol says, the verdict is taken from whole windows, and the split by nights stands below.' : 'No leak is found, and the verdict is taken from the split by nights.'}`); // prettier-ignore
  say('## The laws', '', 'CRPS is the mean error of a told distribution, mag; less is better. In training, windows were left out in turns.', '', all(main), '', climbs(main), '', '![The laws](laws.svg)', '', '![Passes by phase](phase.svg)');
  const second = main === byNights ? byWindows : byNights;
  if (second) say(`### By the other split (${second.split === 'second' ? 'whole windows' : 'nights'})`, '', `${size(second.training)} against ${size(second.validation)}. Chosen: ${law(second.chosen).name}. Bias ${signed(second.final.bias)}, in 68 % ${pc(second.final.in68)}, in 95 % ${pc(second.final.in95)}, CRPS ${f2(second.final.crps, 3)}.`, '', all(second)); // prettier-ignore

  const part = (v: readonly ({ name: string } & Partial<Score>)[]) => rows(['', 'Passes', 'Bias (95 %)', 'r.m.s.', 'in 68 %', 'in 95 %'], v.filter((q) => q.passes).map((q) => [q.name, q.passes!, `${signed(q.bias!)} (${signed(q.biasFrom!)} … ${signed(q.biasTo!)})`, f2(q.rms), pc(q.in68), pc(q.in95)])); // prettier-ignore
  say('## Where it holds', '', `On validation passes, by the chosen law. The range that can be promised: ${main.range ? `phases of ${main.range[0]}° to ${main.range[1]}°` : 'none'}.`, '', part(main.phases), '', part(main.others), '', '![Residuals](residuals.svg)');

  say('## Three kinds of error', '', rows(['', 'mag', 'How'], [
    ['**Instrument**: stars of a picture about its zero point', f2(median(used.map((q) => q.r.stars.held.rms!)), 3), 'median of the held-out r.m.s., one star'],
    ['stars near the trail', f2(median(near), 3), `median size of their mean, ${near.length} pictures`],
    ['MASCOT less ALPACA', `${signed(camera.mean)} ± ${f2(camera.sd)}`, `${camera.passes} passes; the scatter is that of passes. Not taken out anywhere`],
    ['colour of the station ± 0.3 in B − V', f2(median(used.map((q) => Math.max(...q.r.colour.map(Math.abs)))), 3), 'the colour is not known'],
    ['one second', f2(median(used.flatMap((q) => q.good.map((x) => x.error))), 3), 'noise along the trail'],
    ['**Extraction**: sums half as wide again', f2(median(used.map((q) => Math.abs(q.widening))), 3), 'median over pictures'],
    ['from a picture to the next', f2(step, 3), `${jumps.length} pairs in one pass, slope of the law taken out; for one picture, calibration in it`],
    ['**The station**: between passes', f2(station), 'over the line in phase, less the step above'],
    ['within a pass', f2(line.within), 'samples of 10 s about the line with the pass’s own shift'],
  ]), '', `The clock of the camera: ${clocks.length} pictures tell it, ${signed(median(clocks))} s in the median, from ${signed(Math.min(...clocks))} to ${signed(Math.max(...clocks))} s. Geometry is taken by the place on the trail, so it moves no magnitude. The air and the lens together take ${f2(median(used.map((q) => q.r.lost[0])))} mag at 30° and ${f2(median(used.map((q) => q.r.lost[1])))} at 60° more than at the zenith; the stars of a picture cannot part the two. Where MASCOT's shutter was open longer than it says, its stars got more light and the station comes out too faint by the same: ${f2(median(cameras.map((c) => c.shutter).filter(Number.isFinite)))} mag in the median of ${cameras.filter((c) => Number.isFinite(c.shutter)).length} passes that show both ends. That is told beside the difference (cameras.csv) and not taken out of it.`, '', '![The two cameras](cameras.svg)'); // prettier-ignore

  say('## The edge of the shadow', '', `Fall from the level between 6 and 10 radii, slope of the line in phase taken out, mag, against the height of the Sun's centre over the limb of the solid Earth, in radii of the Sun. ${testPasses.length} validation passes follow the curve of the training to ${f2(shadowRms)} mag r.m.s. from 1 to 6: by the protocol (8 passes, 0.3 mag) it **${shadowHolds ? 'holds' : 'does not hold'}**.`, '', rows(['Height', 'Training', 'Median', '68 %', 'Validation', 'Median', 'Without air'], shadow.map((q) => [f2(q.daylight, 1), q.training, f2(q.curve), `${f2(q.low)} … ${f2(q.high)}`, q.validation, f2(q.told), Number.isFinite(q.solid) ? f2(q.solid) : 'dark'])), '', '![The shadow](shadow.svg)'); // prettier-ignore
  say('## Flashes', '', `${flashes.length} in ${f2(minutes, 0)} minutes in the whole Sun: ${f2(rate, 3)} a minute (95 %: ${f2(rates[0], 3)} … ${f2(rates[1], 3)}), on ${new Set(flashes.map((x) => x.pass)).size} passes of ${watched.size}. ${flashes.length ? `Median size ${f2(median(flashes.map((x) => x.size)))} mag, the largest ${f2(Math.max(...flashes.map((x) => x.size)))}; ${f2(median(flashes.map((x) => x.seconds)), 0)} s long in the median.` : ''} A glint that lasts 10 s or more is not counted here, but it is in the samples of the law. Seconds fainter by as much, which nothing should make: ${dips.length}; that is how many of them may be faults. What is shorter than half a second does not show in a median of a second.`, '', flashes.length ? rows(['UTC', 'Phase', 'Brighter by', 'V', 'Seconds'], [...flashes].sort((a, b) => b.size - a.size).slice(0, 12).map((x) => [x.utc.replace('T', ' '), `${f2(x.phase, 0)}°`, f2(x.size), f2(x.v), x.seconds])) : ''); // prettier-ignore

  const learnt = learning(samples, main.split, main.chosen),
    wide = Math.sqrt(line.between ** 2 + line.within ** 2);
  say('## Is the sample enough', '', rows(['Training passes', 'CRPS on validation', '68 % of draws'], learnt.map((l) => [l.n, f2(l.crps, 3), `${f2(l.from, 3)} … ${f2(l.to, 3)}`])), '', `Passes scatter by ${f2(line.between)} mag. The level to 0.1 mag (one sigma) takes ${Math.ceil((wide / 0.1) ** 2)} passes, a coverage of 68 % known to ± 5 % takes ${Math.ceil((0.68 * 0.32) / 0.0025)} on validation. More passes make the law surer, not a pass: ${f2(line.between)} mag stay.`, '', '![Learning](learning.svg)'); // prettier-ignore

  const again: [string, ((x: (typeof samples)[number]) => boolean) | undefined][] = [
    ['all, as above', () => true], ['stars to 0.10 mag, as in the trial', (x) => x.held <= 0.1], ['without the Moon', (x) => x.moon < 0], ['30° high or more', (x) => x.up >= 30], ['from 2024 on', (x) => x.year >= 2024], ['every detector, full pixels as they came', undefined],
  ]; // prettier-ignore
  say('## The same with other choices', '', 'They decide nothing; they show on what the answer hangs.', '', rows(['', 'Passes', 'Chosen', 'Bias', 'in 68 %', 'in 95 %', 'CRPS'], again.map(([name, test]) => {
    const v = test ? samples.filter(test) : every;
    if (!both(v) || !['training', 'validation'].every((q) => v.some((x) => x[main.split] === q))) return [name, new Set(v.map((x) => x.pass)).size, 'too few', '', '', '', ''];
    const q = study(v, main.split);
    return [name, q.training.passes + q.validation.passes, q.chosen, signed(q.final.bias), pc(q.final.in68), pc(q.final.in95), f2(q.final.crps, 3)];
  }))); // prettier-ignore

  const word = (key: string) => main.entries.get(key)!.validation,
    step1 = main.steps.find((q) => q.to === 'P')!,
    step3 = main.steps.at(-1)!;
  say('## The hypotheses', '', rows(['', 'Said', 'Found'], [
    ['H1', 'phase tells something', step1.taken ? `yes: ${f2(100 * step1.gain, 1)} % of the CRPS` : 'not shown'],
    ['H2', 'the line of 2005 is too bright', word('L05').biasFrom > 0 ? `yes, by ${f2(word('L05').bias)} mag` : `not shown: ${signed(word('L05').bias)} mag (${signed(word('L05').biasFrom)} … ${signed(word('L05').biasTo)})`],
    ['H3', 'what is left is a shift of a whole pass', line.between > 2 * Math.max(step, line.within) ? `yes: ${f2(line.between)} mag between passes, ${f2(line.within)} within one, ${f2(step)} by the measurement` : `not shown: ${f2(line.between)} between, ${f2(line.within)} within, ${f2(step)} by the measurement`],
    ['H4', 'how it stands takes a part of it away', step3.taken ? `yes, by ${law(step3.to).name}: ${f2(100 * step3.gain, 1)} %` : `not shown: the best, ${law(step3.to).name}, gave ${f2(100 * step3.gain, 1)} %`],
    ['H5', 'one curve at the edge of the shadow', shadowHolds ? 'yes' : 'not shown'],
  ])); // prettier-ignore

  numbers = { split: main.split, leak: tie, chosen: main.chosen, parameters: e.fit.p, parametersOfAll: full.p, between: e.fit.between, within: e.fit.within, told: { kind: main.told.kind, text: main.told.text, quantiles: [0.025, 0.16, 0.5, 0.84, 0.975].map((q) => [q, main.told.at(q, Math.PI / 2)]) }, final: s, half: main.half, range: main.range, criteria, laws: Object.fromEntries(LAWS.map((l) => [l.key, { name: l.name, parameters: main.entries.get(l.key)!.fit.p, training: main.entries.get(l.key)!.learnt, validation: main.entries.get(l.key)!.validation }])), steps: main.steps, shapes: main.shapes, cameras: camera, errors: { step, station, line }, clocks, shadow, shadowRms, flashes: { count: flashes.length, minutes, rate, rates, dips: dips.length }, learning: learnt }; // prettier-ignore

  // ---- Figures ----
  const deg = (x: Sample) => (x.phase * 180) / Math.PI,
    svg = (name: string, text: string) => writeFileSync(join(out, name), text),
    look = () => Promise.all(['phase', 'laws', 'shadow', 'residuals', 'learning', 'cameras'].map((n) => sharp(join(out, `${n}.svg`)).png().toFile(join(out, `${n}.png`))));
  const ladder = Array.from({ length: 131 }, (_, k) => 20 + k);
  const flatLaw = ['D', 'P', 'P2', 'L05', 'S05', 'E6'].includes(main.chosen) ? main.chosen : 'P',
    drawnFit = main.entries.get(flatLaw)!,
    told = flatLaw === main.chosen ? main.told : drawnFit.told,
    of = (phase: number) => drawnFit.fit.law.at(drawnFit.fit.p, { phase: (phase * Math.PI) / 180 } as Sample);
  const marks: Mark[] = [];
  const band = (q: number, opacity: number): Mark => ({ kind: 'area', colour: 'blue', opacity, points: ladder.map((a) => [a, of(a) + told.at((1 - q) / 2, (a * Math.PI) / 180), of(a) + told.at((1 + q) / 2, (a * Math.PI) / 180)]) });
  marks.push(band(0.95, 0.1), band(0.68, 0.16));
  for (const [side, colour] of [['training', 'grey'], ['validation', 'orange']] as const)
    for (const v of groups(samples.filter((x) => x[main.split] === side), (x) => x.picture).values()) marks.push({ kind: 'line', colour, width: 1.2, opacity: 0.8, points: v.map((x) => [deg(x), x.m]) }); // prettier-ignore
  marks.push({ kind: 'line', colour: 'blue', width: 2.5, points: ladder.map((a) => [a, of(a)]) });
  marks.push({ kind: 'line', colour: 'aqua', width: 2, dash: true, points: ladder.map((a) => [a, -1.9506 + (0.4215 * a * Math.PI) / 180]) });
  svg('phase.svg', chart({ title: 'Brightness at 1000 km by phase', note: 'a line for each picture; the law with its 68 % and 95 %', x: 'phase angle, °', y: 'V at 1000 km, mag (bright above)', from: [20, 2], to: [150, -3], marks, legend: [['grey', 'training'], ['orange', 'validation'], ['blue', drawnFit.fit.law.name], ['aqua', 'line of 2005']] })); // prettier-ignore
  const res = [...groups(e.off, (o) => o.x.pass).values()].map((v): [number, number] => [median(v.map((o) => deg(o.x))), mean(v.map((o) => o.off))]);
  svg('residuals.svg', chart({ title: 'What the law leaves on validation passes', note: 'a point for each pass at its middle phase; lines at the 68 %', x: 'phase angle, °', y: 'measured less law, mag', from: [20, 2], to: [150, -2], marks: [{ kind: 'line', colour: 'grey', width: 1, points: [[20, 0], [150, 0]] }, ...[0.16, 0.84].map((q): Mark => ({ kind: 'line', colour: 'blue', width: 1.5, dash: true, points: ladder.map((a) => [a, main.told.at(q, (a * Math.PI) / 180)]) })), { kind: 'points', colour: 'orange', points: res }], legend: [] })); // prettier-ignore
  const order = [...LAWS].sort((a, b) => main.entries.get(a.key)!.validation.crps - main.entries.get(b.key)!.validation.crps),
    top = 1.1 * Math.max(...order.map((l) => main.entries.get(l.key)!.validation.crps));
  svg('laws.svg', chart({ title: 'The laws on passes that took no part', note: 'CRPS, mag: less is better. The chosen one in blue', x: 'CRPS, mag', y: '', from: [0, order.length], to: [top, 0], rows: order.map((l) => l.name), marks: order.map((l, i): Mark => ({ kind: 'bar', colour: l.key === main.chosen ? 'blue' : 'grey', points: [[main.entries.get(l.key)!.validation.crps, i]], label: f2(main.entries.get(l.key)!.validation.crps, 3) })), legend: [] })); // prettier-ignore
  const shown = shadow.filter((q) => Number.isFinite(q.curve));
  svg('shadow.svg', chart({ title: 'The light falls before the limb reaches the Sun', note: 'medians of passes, 68 % of the training', x: 'Sun’s centre over the limb, radii of the Sun', y: 'fainter by, mag', from: [6.3, 6], to: [-1.3, -0.5], marks: [{ kind: 'area', colour: 'blue', opacity: 0.16, points: shown.map((q) => [q.daylight, q.low, q.high]) }, { kind: 'line', colour: 'blue', width: 2, points: shown.map((q) => [q.daylight, q.curve]) }, { kind: 'points', colour: 'orange', points: shadow.filter((q) => q.validation).map((q) => [q.daylight, q.told]) }, { kind: 'line', colour: 'grey', width: 2, dash: true, points: Array.from({ length: 71 }, (_, k): [number, number] => [6 - k / 10, -2.5 * Math.log10(disc(6 - k / 10) || 1e-9)]).filter((q) => q[1] < 6) }], legend: [['blue', 'training'], ['orange', 'validation'], ['grey', 'Earth without air']] })); // prettier-ignore
  svg('learning.svg', chart({ title: 'What more passes would bring', note: 'mean of 30 draws, and where 68 % of them lie', x: 'passes in training', y: 'CRPS on validation, mag', from: [0, 0], to: [1.05 * learnt.at(-1)!.n, 1.2 * Math.max(...learnt.map((l) => l.to))], marks: [{ kind: 'area', colour: 'blue', opacity: 0.16, points: learnt.map((l) => [l.n, l.from, l.to]) }, { kind: 'line', colour: 'blue', width: 2, points: learnt.map((l) => [l.n, l.crps]) }, { kind: 'points', colour: 'blue', points: learnt.map((l) => [l.n, l.crps]) }], legend: [] })); // prettier-ignore
  svg('cameras.svg', chart({ title: 'MASCOT less ALPACA', note: 'a point for each pass; the gate at ± 0.20', x: 'height in the sky, °', y: 'mag (MASCOT brighter below)', from: [20, -1], to: [90, 1], marks: [{ kind: 'line', colour: 'grey', width: 1, points: [[20, 0], [90, 0]] }, ...[-0.2, 0.2].map((y): Mark => ({ kind: 'line', colour: 'blue', width: 1.5, dash: true, points: [[20, y], [90, y]] })), { kind: 'points', colour: 'orange', points: cameras.map((c) => [c.up, c.difference]) }], legend: [] })); // prettier-ignore
  // To be looked at before the full run.
  if (plan.short) await look();
} else say(`## The end: **${verdict.end}**`, '', `${verdict.why}. Nothing was fitted.`, '', '## Recommendation', '', 'Do not take it into Stellune. The estimate on the card stays an estimate.');

const notSeen = excluded.filter((e) => e.gate === 'trail' && e.camera === 'ALPACA').length,
  lost = excluded.filter((e) => e.gate === 'work').length;
const names: Record<string, string> = { work: 'not fetched, or its job was cut off', sky: 'the stars were not found (cloud, dawn), or the program stopped', Q1: 'place of the trail', Q2: 'full pixels', Q3: 'stars', Q4: 'sums', Q5: 'too few good seconds', trail: 'the stars are good, the station is not seen' };
text.splice(where, 0,
  '## What was measured', '',
  `${plan.over} passes went over 20° at Paranal with the Sun under −6°, from ${plan.from.slice(0, 10)} to ${plan.to.slice(0, 10)}. ${plan.passes.length} of them are in this run, on ${inPlan('ALPACA')} pictures of ALPACA and ${inPlan('MASCOT')} of MASCOT. ${pictures.length} and ${other.length} came through the gates; ${new Set(samples.map((x) => x.pass)).size} passes give ${samples.length} samples of 10 s in the whole Sun.`, '',
  rows(['Gate', 'Pictures of ALPACA left out'], [...gates].map(([g, v]) => [`${g}: ${names[g]}`, v.length])), '',
  rows(['Detector of ALPACA', 'Pictures', 'Passes', 'Full', 'In the law'], detectors.map((d) => [`${d.width} × ${d.width}`, d.pictures, d.passes, d.full, d.out ? '**no**: more than 2 % of them are full, and a law without its brightest would be too faint' : 'yes'])), '',
  `All of them with their reasons: [excluded.csv](excluded.csv).${notSeen ? ` ${notSeen} where the station should be and is not are a warning: a law made without them is too bright by as much as they were faint.` : ''}${lost ? ` **${lost} pictures were not got**; running the jobs that failed again takes them up.` : ''}`, '',
); // prettier-ignore
say('## What stays uncertain', '',
  '- The colour of the station is taken to be the Sun’s. ALPACA’s filter is 400 to 700 nm and no V; the stars turn one into the other.',
  '- MASCOT has no filter and sees a star in a pixel or two. Its difference is told and not explained.',
  '- One place on the Earth. Where passes at Paranal do not go (geometry, hours, seasons), nothing is known.',
  '- Passes below 20°, by day and in bright twilight are not in it.',
  '- How the station was really turned on each day, and what was docked, is not in the data; the box supposes that it keeps one side to the Earth.',
  `- ${notSeen} pictures on which it was not seen, and seconds left out as full, take part only as counts.`); // prettier-ignore
say('## Data', '',
  'Based on data obtained from the ESO Science Archive Facility, programmes 60.A-9300(B) (ALPACA) and 60.A-9300(A) (MASCOT), CC BY 4.0. Every picture has its link and SHA-256 in [pictures.csv](pictures.csv). The way of the station: NASA’s public trajectory (branch `data/orbits`). Stars: HYG (CC BY-SA 4.0) and Gaia DR4 (ESA/Gaia/DPAC). The line of 2005: R. Eberst and T. Molczan, [SeeSat-L](http://www.satobs.org/seesat/Aug-2005/0114.html).', '',
  'Files: [samples.csv](samples.csv) (the catalogue, 10 s each), `seconds.csv.gz` (each second), [pictures.csv](pictures.csv), [excluded.csv](excluded.csv), [cameras.csv](cameras.csv), [shadow.csv](shadow.csv), [flashes.csv](flashes.csv), [result.json](result.json). The pictures of each trail are in the artifacts of the run for 90 days.'); // prettier-ignore
writeFileSync(join(out, 'REPORT.md'), text.join('\n'));
writeFileSync(join(out, 'result.json'), JSON.stringify({ short: plan.short, verdict, pictures: { planned: inPlan('ALPACA'), used: pictures.length, mascot: other.length, notFetched: lost, notSeen }, ...numbers }, (_, v: unknown) => (typeof v === 'number' ? Number(v.toPrecision(6)) : v), 1));
console.log(text.join('\n'));
