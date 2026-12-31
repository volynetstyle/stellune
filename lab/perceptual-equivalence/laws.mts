// The laws of README.md on the recorded skies, against its bounds. Numbers only: no browser, no GPU.
//   node --experimental-strip-types lab/perceptual-equivalence/laws.mts <folder of the records>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { margin } from '../../src/app/objects/sight.ts';
import { centrePixelAngle } from '../../src/render/projection.ts';

const DEG = Math.PI / 180,
  MIN = DEG / 60,
  LIMIT = 6.5,
  FWHM = 1.6,
  /** Light of V = 0, lux (points.wgsl, V0_LUX). */
  V0 = 683 * 106.8564 * 3.631e-11;
const bound = (background: number) => (background > 100 ? 0.5 : -0.3);

interface Sky {
  name: string;
  background: number;
  /** ln of the exposure by ln of the field. */
  exposure: (fov: number) => number;
}
const [folder = ''] = process.argv.slice(2);
const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((f) =>
  /(venus|jupiter|sirius|vega|night)\.json$/.test(f),
);
type Row = { sky: string; sun: number; moon: number; fov: number; background: number; exposure: number };
const skies: (Sky & { body: string; sun: number })[] = [];
for (const file of files) {
  const rows = JSON.parse(readFileSync(join(folder, file), 'utf8')) as Row[],
    body = /(\w+)\.json$/.exec(file)![1]!;
  for (const key of new Set(rows.map((r) => r.sky))) {
    const own = rows.filter((r) => r.sky === key).sort((a, b) => b.fov - a.fov),
      wide = own.find((r) => r.fov === 70)!;
    skies.push({
      body,
      sun: wide.sun,
      name: `${body} Sun ${wide.sun.toFixed(0)}° Moon ${wide.moon.toFixed(0)}°`,
      background: wide.background,
      exposure(fov) {
        const i = Math.max(
            1,
            own.findIndex((r) => r.fov <= fov),
          ),
          a = own[i - 1]!,
          b = own[i]!,
          t = Math.min(1, Math.max(0, Math.log(a.fov / fov) / Math.log(a.fov / b.fov)));
        return Math.exp(Math.log(a.exposure) * (1 - t) + Math.log(b.exposure) * t);
      },
    });
  }
}
if (skies.length !== 30) throw new Error(`${skies.length} skies and not 30`);

/** The share of a point's light in the pixels around it, for a point in the middle of one, with how many have it. */
const ALPHA2 = (0.9807295883503098 * FWHM) ** 2;
function profile(radius: number) {
  const n = 16,
    found = new Map<number, [share: number, count: number]>(),
    reach = Math.ceil(radius);
  for (let y = 0; y <= reach; y++)
    for (let x = 0; x <= y; x++) {
      if (Math.hypot(x, y) > radius) continue;
      let sum = 0;
      for (let j = 0; j < n; j++)
        for (let i = 0; i < n; i++) {
          const u = x + (i + 0.5) / n - 0.5,
            v = y + (j + 0.5) / n - 0.5;
          sum += 2 / (Math.PI * ALPHA2 * (1 + (u * u + v * v) / ALPHA2) ** 3);
        }
      const many = x === 0 && y === 0 ? 1 : x === 0 || x === y ? 4 : 8;
      found.set(1000 * y + x, [sum / (n * n), many]);
    }
  return [...found.values()];
}
const WIDE = profile(14);
/** The tone curve of display.wgsl on luminance × exposure. */
const tone = (y: number) => Math.min(1, (y * (1 + y / 144)) / (1 + y));

interface Display {
  name: string;
  height: number;
  ratio: number;
  /** The angle under which a CSS pixel is seen. */
  pixel: number;
  white: number;
  /** Light on the glass, cd/m². */
  glass: number;
}
/** D of a point of `lux` on the display. */
function shown(lux: number, background: number, exposure: number, fov: number, display: Display, shares = WIDE) {
  const pixel = centrePixelAngle(fov, display.height * display.ratio),
    flat = tone(background * exposure);
  let sum = 0;
  for (const [share, many] of shares)
    sum += many * (tone((background + (lux * share) / (pixel * pixel)) * exposure) - flat);
  const seen = (display.pixel / display.ratio) ** 2;
  return margin(Math.max(1e-30, sum * display.white * seen), flat * display.white + display.glass, LIMIT);
}
/** How much the view shrinks the sky. */
const shrink = (fov: number, d: Display) => centrePixelAngle(fov, d.height) / d.pixel;

type Law = (lux: number, sky: Sky, fov: number, known: Display) => number;
const h0: Law = () => 1;
const h1: Law = (_, __, fov, known) => Math.max(1, shrink(fov, known) ** 2);
const TOP = 1e6;
const h2: Law = (lux, sky, fov, known) => {
  const s = shrink(fov, known);
  if (s <= 1) return 1;
  const exposure = sky.exposure(fov),
    at = (gain: number) => shown(lux * gain, sky.background, exposure, fov, known),
    now = at(1),
    there = margin(lux, sky.background, LIMIT);
  const target = now + (there - now) * Math.min(1, Math.log2(s));
  if (now >= target) return 1;
  if (at(TOP) < target) return TOP;
  let low = 0,
    high = Math.log(TOP);
  for (let i = 0; i < 40; i++) {
    const middle = (low + high) / 2;
    if (at(Math.exp(middle)) < target) low = middle;
    else high = middle;
  }
  return Math.exp(high);
};
const LAWS: [string, Law][] = [
  ['H0', h0],
  ['H1', h1],
  ['H2', h2],
];
const DISPLAYS: Display[] = [
  { name: 'phone', height: 844, ratio: 3, pixel: 1.91 * MIN, white: 400, glass: 0 },
  { name: 'laptop', height: 982, ratio: 2, pixel: 1.31 * MIN, white: 300, glass: 0 },
  { name: 'monitor', height: 1440, ratio: 1, pixel: 1.23 * MIN, white: 250, glass: 0 },
];
/** What the app knows of any display today. */
const assumed = (d: Display): Display => ({ ...d, pixel: 2 * Math.atan(0.5 / (96 * 28)), white: 200, glass: 0 });

let failed = false;
const report: Record<string, unknown> = {};
const f = (v: number, digits = 2) => v.toFixed(digits);

// ---------------------------------------------------------------- A0
{
  const lab: Display = {
    name: 'lab',
    height: 1080,
    ratio: 1,
    pixel: 2 * Math.atan(0.5 / (96 * 28)),
    white: 200,
    glass: 0,
  };
  const lines = readFileSync(new URL('runs.csv', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .slice(1);
  let counted = 0,
    worst = 0,
    wrong = 0,
    over = 0;
  for (const line of lines) {
    const [body, sun, ...rest] = line.split(','),
      [fov, lux, background, , screen, low, high] = rest.map(Number) as number[];
    if (high! - low! >= 0.4) continue;
    const sky = skies.find((s) => s.body === body && Math.abs(s.sun - Number(sun)) < 0.3)!,
      radius = fov === 3 ? 9 : fov === 10 ? 4 : 3;
    const d = shown(lux!, background!, sky.exposure(fov!), fov! * DEG, lab, profile(radius)),
      off = d - screen!;
    counted++;
    if (Math.abs(off) > Math.abs(worst)) worst = off;
    if (Math.abs(off) > 0.3) {
      over++;
      console.log(`  A0 ${body} Sun ${sun}° ${fov}°: model ${f(d)}, picture ${f(screen!)}`);
    }
    if (d >= bound(background!) !== screen! >= bound(background!)) wrong++;
  }
  const ok = over === 0 && wrong === 0;
  console.log(
    `A0 ${ok ? 'passed' : 'FAILED'}: ${counted} of ${lines.length} pictures, worst ${f(worst)} mag, ${over} over 0.3, ${wrong} wrong verdicts`,
  );
  report.A0 = { counted, worst, over, wrong, ok };
  failed ||= !ok;
}

// ---------------------------------------------------------------- the laws
const FOVS: number[] = [];
for (let fov = 120; fov >= 1; fov /= 1.01) FOVS.push(fov);
const POINTS = Array.from({ length: 47 }, (_, i) => -4.5 + 0.25 * i);

/** `every`: only each so many of the fields, where the steps between them (A3) are not asked for. */
function judge(law: Law, display: Display, known: Display, every = 1) {
  const r = {
    A1: 0,
    A2: 0,
    A3: 0,
    A4surface: 0,
    A4step: 0,
    A5: 0,
    A7: 0,
    cases1: 0,
    cases2: 0,
    gain: 1,
    core: 0,
    apart: 0,
    where: {} as Record<string, string>,
    lost: new Set<string>(),
    false: new Set<string>(),
  };
  const worse = (
    key: 'A3' | 'A4surface' | 'A4step' | 'A5' | 'A7' | 'gain' | 'core' | 'apart',
    v: number,
    where: () => string,
  ) => {
    if (v > r[key]) {
      r[key] = v;
      r.where[key] = where();
    }
  };
  for (const sky of skies) {
    const c = bound(sky.background);
    let before: number[] | undefined;
    for (const fov of FOVS.filter((_, i) => i % every === 0)) {
      const rad = fov * DEG,
        exposure = sky.exposure(fov),
        s = shrink(rad, display),
        at = (v: number) => () => `${sky.name}, V ${v}, ${f(fov, 1)}°`;
      const now: number[] = [];
      let brighter = Infinity;
      for (const v of POINTS) {
        const lux = V0 * 10 ** (-0.4 * v),
          gain = law(lux, { ...sky, exposure: () => exposure }, rad, known),
          there = margin(lux, sky.background, LIMIT),
          d = shown(lux * gain, sky.background, exposure, rad, display);
        now.push(d);
        // As in the pictures: far under the threshold nothing is compared.
        const counts = there > -3 || d > -3;
        if (s >= 2 && there >= c + 0.25) {
          r.cases1++;
          worse('apart', Math.abs(d - there), at(v));
          if (d < c) {
            r.A1++;
            r.lost.add(sky.name);
          }
        }
        if (s >= 1 && there < c - 0.25) {
          r.cases2++;
          if (d >= c) {
            r.A2++;
            r.false.add(sky.name);
          }
        }
        if (before && counts) worse('A3', Math.abs(d - before[now.length - 1]!), at(v));
        worse('A5', Math.max(1 - gain, shrink(rad, known) <= 1 ? gain - 1 : 0), at(v));
        worse('A7', d - brighter, at(v));
        brighter = d;
        if (counts && there >= c) {
          worse('gain', gain, at(v));
          // Pixels of the device within which the picture is at 0.95 of white and more.
          const pixel = centrePixelAngle(rad, display.height * display.ratio);
          const core = WIDE.reduce(
            (n, [share, many]) =>
              n + (tone((sky.background + (lux * gain * share) / pixel ** 2) * exposure) >= 0.95 ? many : 0),
            0,
          );
          worse('core', core, at(v));
        }
      }
      before = now;
    }
    // From point to disc, at three fields: sources of any size, each as bright as a point of V −2 while it is one.
    for (const fov of [100, 70, 40]) {
      const rad = fov * DEG,
        exposure = sky.exposure(fov),
        lux = V0 * 10 ** 0.8,
        gain = law(lux, { ...sky, exposure: () => exposure }, rad, known);
      let last: number | undefined;
      for (let size = 0.02; size < 30; size *= 1.01) {
        const g = 1 + (gain - 1) * 2 ** -(size * size),
          where = () => `${sky.name}, ${f(size)} f, ${fov}°`;
        if (size >= 3) worse('A4surface', g - 1, where);
        // The light it adds: its flux with the gain, which is what D of a small source follows.
        const d = 2.5 * Math.log10(g);
        if (last !== undefined) worse('A4step', Math.abs(d - last), where);
        last = d;
      }
    }
  }
  return r;
}
const passed: Record<string, boolean> = {};
for (const [name, law] of LAWS) {
  passed[name] = true;
  for (const display of DISPLAYS) {
    const r = judge(law, display, display),
      base = name === 'H0' ? r.A2 : (report[`H0 ${display.name}`] as { A2: number }).A2;
    const ok = {
      A1: r.A1 === 0,
      A2: r.A2 <= base,
      A3: r.A3 <= 0.15,
      A4: r.A4surface <= 0.05 && r.A4step <= 0.15,
      A5: r.A5 <= 1e-9,
      A7: r.A7 <= 1e-6,
    };
    if (Object.values(ok).includes(false)) passed[name] = false;
    report[`${name} ${display.name}`] = { ...r, lost: [...r.lost], false: [...r.false], ok };
    console.log(
      `${name} ${display.name}: ` +
        `A1 ${r.A1}/${r.cases1} lost${ok.A1 ? '' : ' FAILED'} | A2 ${r.A2}/${r.cases2} false (now ${base})${ok.A2 ? '' : ' FAILED'} | ` +
        `A3 ${f(r.A3, 3)}${ok.A3 ? '' : ' FAILED'} | A4 ${f(100 * r.A4surface, 1)} %, ${f(r.A4step, 3)}${ok.A4 ? '' : ' FAILED'} | ` +
        `A5 ${ok.A5 ? 'ok' : 'FAILED'} | A7 ${ok.A7 ? 'ok' : 'FAILED ' + f(r.A7, 3)} | gain ≤ ${r.gain.toPrecision(3)}, white core ≤ ${r.core} px, D apart ≤ ${f(r.apart)}`,
    );
    for (const [key, where] of Object.entries(r.where)) console.log(`    ${key}: ${where}`);
    if (r.lost.size) console.log(`    lost in: ${[...r.lost].join('; ')}`);
    if (r.false.size) console.log(`    false in: ${[...r.false].join('; ')}`);
  }
  console.log(`${name}: ${passed[name] ? 'PASSED' : 'FAILED'}`);
}
// ---------------------------------------------------------------- told beside
for (const [name, law] of LAWS)
  for (const display of DISPLAYS) {
    const blind = judge(law, display, assumed(display), 8),
      lit = judge(law, { ...display, glass: 5 }, display, 8);
    report[`${name} ${display.name} beside`] = { blind: [blind.A1, blind.A2], lit: [lit.A1, lit.A2] };
    console.log(
      `beside, ${name} ${display.name}: every pixel taken for 1.28′: ${blind.A1} lost, ${blind.A2} false | 5 cd/m² on the glass: ${lit.A1} lost, ${lit.A2} false`,
    );
  }
writeFileSync(join(folder, 'laws.json'), JSON.stringify(report, null, 1));
console.log(
  failed
    ? 'NO VERDICT: the model is not the display (A0)'
    : `VERDICT: ${['H1', 'H2'].filter((n) => passed[n]).join(', ') || 'no law'} passed`,
);
