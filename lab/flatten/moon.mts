// The Moon's integral: this build and one with polynomials for the inverse functions, against master: the same numbers?
// In what time, warm and cold?
//   node --experimental-transform-types lab/flatten/moon.mts [cold <variant>]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type * as Moon from '../../src/physics/moon.ts';
import { moonLevels } from '../../src/render/moonMap.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const POLY = `
const quarter = Math.PI / 2;
/** Abramowitz and Stegun 4.4.46, 2e-8. */
const acos01 = (x: number) =>
  Math.sqrt(1 - x) *
  (1.570796305 +
    x * (-0.2145988016 + x * (0.0889789874 + x * (-0.0501743046 + x * (0.030891881 + x * (-0.0170881256 + x * (0.0066700901 - x * 0.0012624911)))))));
export const asinP = (x: number) => (x < 0 ? acos01(-x) - quarter : quarter - acos01(x));
export const acosP = (x: number) => (x < 0 ? Math.PI - acos01(-x) : acos01(x));
/** 4.4.49, 2e-8. */
export const atan2P = (y: number, x: number) => {
  const a = Math.abs(x), b = Math.abs(y), steep = b > a, q = steep ? a / b : b / a, z = q * q;
  let t = q * (1 + z * (-0.3333314528 + z * (0.1999355085 + z * (-0.1420889944 + z * (0.1065626393 + z * (-0.07528964 + z * (0.0429096138 + z * (-0.0161657367 + z * 0.0028662257))))))));
  if (steep) t = quarter - t;
  if (x < 0) t = Math.PI - t;
  return y < 0 ? -t : t;
};
`;
const source = readFileSync(root + 'src/physics/moon.ts', 'utf8');
const put = (s: string, a: string, b: string) => {
  if (s.split(a).length !== 2) throw Error('not once: ' + a);
  return s.replace(a, () => b);
};
let poly = put(source, 'Math.acos(radius * h) / (Math.PI / 2)', 'acosP(radius * h) / (Math.PI / 2)');
poly = put(poly, '0.5 + Math.atan2(ny, nx)', '0.5 + atan2P(ny, nx)');
poly = put(poly, '0.5 - Math.asin(Math.max(-1, Math.min(1, nz)))', '0.5 - asinP(Math.max(-1, Math.min(1, nz)))');
writeFileSync(root + 'src/physics/moon.poly.ts', poly + POLY);

type Module = typeof Moon;
const files: Record<string, string> = {
  before: '../../../base/src/physics/moon.ts',
  now: '../../src/physics/moon.ts',
  polynomials: '../../src/physics/moon.poly.ts',
};
const { data, info } = await sharp(root + 'public/textures/moon.webp').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { map } = moonLevels(data, info.width, info.height);

type V = [number, number, number];
/** The Moon seen by an observer `lon`, `lat` in its sky, the Sun at the phase g from there, to the position angle p. */
function geometry(g: number, p: number, lon: number, lat: number): Moon.LunarGeometry {
  const o: V = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
  const a: V = [-Math.sin(lon), Math.cos(lon), 0],
    b: V = [o[1] * a[2] - o[2] * a[1], o[2] * a[0] - o[0] * a[2], o[0] * a[1] - o[1] * a[0]];
  const s = [0, 1, 2].map((k) => Math.cos(g) * o[k]! + Math.sin(g) * (Math.cos(p) * a[k]! + Math.sin(p) * b[k]!)) as V;
  return {
    direction: [-o[0], -o[1], -o[2]],
    toSun: s,
    enuToMoon: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    phaseAngle: g,
    earthSunDistanceAu: 1,
    sunMoonDistanceAu: 1.002,
    earthshine: Array.from({ length: 16 }, (_, i) => 1e-4 * (1 + i / 16) * (1 - Math.cos(g))),
  };
}
const cases: Moon.LunarGeometry[] = [];
for (const deg of [0.001, 0.5, 1.55, 5, 20, 45, 75, 90, 110, 135, 150, 165, 174, 179])
  for (const p of [0, 0.4, Math.PI, 3.5])
    for (const [lon, lat] of [[0, 0], [0.13, 0.11], [-0.12, 0.08], [0.05, -0.12]] as const)
      cases.push(geometry((deg * Math.PI) / 180, p, lon, lat));

if (process.argv[2] === 'cold') {
  const { lunarPhotometry } = (await import(files[process.argv[3]!]!)) as Module;
  const at = [performance.now()];
  for (let i = 0; i < 60; i++) {
    lunarPhotometry(cases[(i * 37) % cases.length]!, map);
    at.push(performance.now());
  }
  const span = (a: number, b: number) => ((at[b]! - at[a]!) / (b - a)).toFixed(2);
  console.log(`${process.argv[3]}: the first ${span(0, 1)} ms, the next four ${span(1, 5)}, to the 20th ${span(5, 20)}, to the 60th ${span(20, 60)}`);
  process.exit(0);
}

const modules = Object.fromEntries(
  await Promise.all(Object.entries(files).map(async ([k, f]) => [k, (await import(f)) as Module] as const)),
);
const { asinP, acosP, atan2P } = modules.polynomials as unknown as Record<string, (...a: number[]) => number>;
let worstAsin = 0, worstAtan = 0;
for (let i = 0; i <= 1e6; i++) {
  const x = i / 5e5 - 1, t = x * Math.PI;
  worstAsin = Math.max(worstAsin, Math.abs(asinP!(x) - Math.asin(x)), Math.abs(acosP!(x) - Math.acos(x)));
  worstAtan = Math.max(worstAtan, Math.abs(atan2P!(Math.sin(t), Math.cos(t)) - Math.atan2(Math.sin(t), Math.cos(t))));
}
console.log(`polynomials: asin and acos within ${worstAsin.toExponential(1)}, atan2 within ${worstAtan.toExponential(1)}`);

for (const name of ['now', 'polynomials']) {
  const worst: Record<string, [number, number]> = {};
  const note = (key: string, i: number, a: ArrayLike<number>, b: ArrayLike<number>) => {
    if (a.length !== b.length) throw Error(key + ' of another length');
    let scale = 0;
    for (let k = 0; k < a.length; k++) scale = Math.max(scale, Math.abs(a[k]!));
    for (let k = 0; k < a.length; k++) {
      const d = Math.abs(a[k]! - b[k]!) / (scale || 1);
      if (!(d <= (worst[key]?.[0] ?? -1))) worst[key] = [d, i];
    }
  };
  cases.forEach((c, i) => {
    const a = modules.before!.lunarPhotometry(c, map, true) as Moon.LunarPhotometry & { surfacePhase: number },
      b = modules[name]!.lunarPhotometry(c, map, true);
    for (const key of ['kSun', 'kEarth', 'reflectance', 'opposition', 'brightAxis'] as const) note(key, i, a[key], b[key]);
    note('glare', i, a.glare.flat(), b.glare.flat());
    for (const m of [0, 1, 2, 3, 4, 5]) {
      const pick = (v: Float64Array) => v.filter((_, k) => k % 6 === m);
      note('cells ' + m, i, pick(a.cells), pick(b.cells));
      note('patches ' + m, i, pick(a.patches), pick(b.patches));
    }
  });
  console.log(`\n${name} against before, the worst of ${cases.length} skies, of the largest in its list:`);
  for (const [k, [d, i]] of Object.entries(worst)) console.log(`  ${k.padEnd(12)} ${d.toExponential(1)}  (sky ${i})`);
}
const before = (await import('../../../base/src/physics/lunarSurface.ts')) as typeof import('../../src/physics/lunarSurface.ts'),
  now = await import('../../src/physics/lunarSurface.ts');
let table = 0;
for (let deg = 0; deg < 180; deg += 0.25) {
  const g = (deg * Math.PI) / 180, a = before.lunarSurfaceTable(g), b = now.lunarSurfaceTable(g);
  for (let k = 0; k < a.length; k++) table = Math.max(table, Math.abs(b[k]! / a[k]! - 1));
}
console.log(`\nthe table of the law, relative, 720 phases: ${table.toExponential(1)}`);

const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;
const times: Record<string, number[]> = {};
let sum = 0;
const time = (name: string, run: (i: number) => number, n = cases.length) => {
  const start = performance.now();
  for (let i = 0; i < n; i++) sum += run(i);
  (times[name] ??= []).push((performance.now() - start) / n);
};
for (let round = 0; round < 12; round++)
  for (const [name, m] of Object.entries(modules)) time(name, (i) => m.lunarPhotometry(cases[i]!, map).kSun[6]!);
for (let round = 0; round < 12; round++) {
  time('its table before', (i) => before.lunarSurfaceTable(cases[i]!.phaseAngle)[40]!);
  time('its table now', (i) => now.lunarSurfaceTable(cases[i]!.phaseAngle)[40]!);
}
console.log('\nwarm, ms, the median of the last eight rounds:');
for (const [k, v] of Object.entries(times)) console.log(`  ${k.padEnd(18)} ${median(v.slice(4)).toFixed(3)}`);
if (!Number.isFinite(sum)) throw Error('not finite');
console.log('\ncold, each in a process of its own, ms an integration:');
for (let round = 0; round < 3; round++)
  for (const name of Object.keys(files))
    process.stdout.write('  ' + execFileSync(process.execPath, ['--experimental-transform-types', '--no-warnings', fileURLToPath(import.meta.url), 'cold', name], { encoding: 'utf8' }));
