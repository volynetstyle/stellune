// A zoom changes the scale of the image, never the world: what it must leave alone on a bright body, in three steps of
// one frame, the radiance before seeing, the radiance after it and the image on the display.
//  - seeing: its width, fitted by an independent convolution of the first with the profile, is the air's at every zoom;
//  - eye: the adapted luminance is the published model on the retinal image (meter.wgsl), evaluated here in Float64 on
//    every pixel;
//  - colour: the eye's white is the same at every zoom, so that a disc does not change its colour as it grows;
//  - halo: a resolved disc keeps its exposure from zoom to zoom, so that its seeing does not swell on the display.
//   node --experimental-strip-types checks/halo.mts [--shard=1/2]
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import { benign, launchChrome, root, startServer } from './browser.mts';
import { shard } from './shard.ts';

const N = 480, MID = N / 2;
interface Runtime { renderer: RenderState & Inspected; sky: Sky; state: { view: View; options: Options } }
const CASES = [
  ...[0.2, 0.1, 0.05, 0.025, 0.0125].map(fov => ({ name: 'high', body: 'venus', t: '2026-12-17T05:20:00Z', fov })),
  { name: 'low', body: 'venus', t: '2026-12-17T03:20:00Z', fov: 0.05 },
  { name: 'crescent', body: 'venus', t: '2026-11-20T04:30:00Z', fov: 0.05 },
  { name: 'day', body: 'venus', t: '2026-12-17T09:00:00Z', fov: 0.05 },
  ...[0.05, 0.025].map(fov => ({ name: 'high', body: 'jupiter', t: '2026-01-14T23:30:00Z', fov })),
  // The seeing grows past any fixed sprite on the target.
  ...[0.01, 0.0025].map(fov => ({ name: 'deep', body: 'uranus', t: '2026-11-25T23:30:00Z', fov })),
];
/** Relative error of the fitted width, where the profile spans enough pixels to be fitted. */
const WIDTH = 0.02, FITTED_PX = 5;
/** Relative error of the metered luminance: 4 × 4 samples in cells of half a σ against every pixel. */
const METER = 0.05;
/** The exposed peak of a resolved disc, largest over smallest at all its zooms, and its limit: below white. */
const STEADY = 1.5, PEAK = 1.5, RESOLVED_PX = 80;
/** Relative spread of the CAT02 gains over the zooms. */
const WHITE = 0.01;
const ALPHA = 0.5 / Math.sqrt(2 ** (1 / 3) - 1);
const out = `${root}checks/out`;
mkdirSync(out, { recursive: true });
/** Model 7 of Vangorp et al. (2015) in Float64: every pixel, a Gaussian of 0.131° at W3C's reference pixel, and the light-weighted mean. */
function adaptation(light: Float64Array) {
  const sigma = 0.131 * Math.PI / 180 / (2 * Math.atan(0.5 / (96 * 28))), reach = Math.ceil(4 * sigma);
  const kernel = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-0.5 * ((i - reach) / sigma) ** 2));
  let image = light.map(v => Math.log(Math.max(v, 1e-6)));
  for (const [along, across] of [[1, N], [N, 1]] as const) {
    const next = new Float64Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      let sum = 0, weight = 0;
      for (let k = Math.max(-reach, -i); k <= Math.min(reach, N - 1 - i); k++) {
        sum += kernel[k + reach]! * image[j * across + (i + k) * along]!;
        weight += kernel[k + reach]!;
      }
      next[j * across + i * along] = sum / weight;
    }
    image = next;
  }
  let squares = 0, sum = 0;
  for (const v of image) { squares += Math.exp(2 * v); sum += Math.exp(v); }
  return squares / sum;
}
const { server, url } = await startServer(5231);
const browser = await launchChrome();
const errors: string[] = [], rows: object[] = [], peaks = new Map<string, number[]>(), whites = new Map<string, number[][]>();
try {
  const page = await browser.newPage({ viewport: { width: N, height: N }, deviceScaleFactor: 1 });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !benign(m.text())) errors.push(m.text()); });
  await page.goto(`${url}?t=${CASES[0]!.t}&lat=0&lon=0&terrain=0&land=field&labels=0&rate=0&milkyway=0&look=venus&fov=1`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 300_000 });
  await page.addStyleTag({ content: 'body *:not(#sky):not(:has(#sky)) { visibility: hidden !important }' });
  for (const c of shard(CASES)) {
    const shot: { linear: Float64Array; state: number[]; alt: number; diameter: number; phase: number; light: number[] }[] = [];
    let image: Buffer | undefined;
    for (const seeing of [0, 2]) {
      const r = await page.evaluate(async ({ c, seeing, N }) => {
        const s = (window as unknown as { stellune: Runtime & { show(q: string): Promise<void> } }).stellune;
        s.state.options = { ...s.state.options, seeing };
        await s.show(`t=${c.t}&look=${c.body}&fov=${c.fov}&terrain=0&labels=0&milkyway=0&rate=0`);
        // The eye settles on what it is shown: a second a frame, thirty time constants.
        for (let i = 0; i < 12; i++) s.renderer.render(s.sky, s.state.view, s.state.options, 1, 100, 1);
        const [p, q, a] = await Promise.all([s.renderer.readScene(0, 0, N, N, 'points'), s.renderer.readScene(0, 0, N, N, 'scene'), s.renderer.readAdaptation()]);
        const y: number[] = [];
        for (let i = 0; i < N * N; i++) y.push(p.data[4 * i + 1]! / a[0]!, q.data[4 * i + 1]! / a[13]!);
        const body = s.sky.planets.find(x => x.name === c.body)!;
        const dir = s.renderer.apparent(body.direction);
        const { right, up } = (s.renderer as unknown as { frame: { view: { right: number[]; up: number[] } } }).frame.view;
        const dot = (u: readonly number[], v: readonly number[]) => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
        return { y, state: [...a], alt: Math.asin(dir[2]) * 180 / Math.PI, diameter: 2 * body.angularRadius * 206265,
          phase: body.phaseAngle * 180 / Math.PI, light: [dot(body.toSun, right), dot(body.toSun, up)] };
      }, { c, seeing, N });
      shot.push({ ...r, linear: Float64Array.from(r.y) });
      if (seeing) image = await page.screenshot({ path: `${out}/halo-${c.body}-${c.name}-${c.fov}.png` });
    }
    const [sharpImage, seen] = shot as [typeof shot[0], typeof shot[0]];
    const { data, info } = await sharp(image!).raw().toBuffer({ resolveWithObject: true });
    const scale = c.fov * 3600 / N; // arcseconds per pixel
    const before = new Float64Array(N * N), after = new Float64Array(N * N);
    let mean = 0, background = Infinity, energy = [0, 0];
    for (let i = 0; i < N * N; i++) {
      before[i] = sharpImage.linear[2 * i]!, after[i] = seen.linear[2 * i]!;
      mean += (seen.linear[2 * i]! + seen.linear[2 * i + 1]!) / (N * N);
      background = Math.min(background, seen.linear[2 * i + 1]!);
      energy = [energy[0]! + before[i]!, energy[1]! + after[i]!];
    }
    const peakBefore = before.reduce((a, b) => Math.max(a, b)), peak = after.reduce((a, b) => Math.max(a, b));
    // The line through the disc's centre toward the light, out past the bright limb.
    const l = Math.hypot(seen.light[0]!, seen.light[1]!), ux = seen.light[0]! / l, uy = -seen.light[1]! / l;
    const limb = seen.diameter / 2 / scale;
    const line: { d: number; x: number; y: number }[] = [];
    for (let d = -MID; d < MID - 1; d++) {
      const x = Math.floor(MID + ux * d), y = Math.floor(MID + uy * d);
      if (x >= 0 && y >= 0 && x < N && y < N) line.push({ d: (x + 0.5 - MID) * ux + (y + 0.5 - MID) * uy, x, y });
    }
    const at = (a: Float64Array, p: { x: number; y: number }) => a[p.y * N + p.x]!;
    const lit: number[] = [];
    for (let i = 0; i < N * N; i++) if (before[i]! > 0) lit.push(i);
    // Moffat β = 3 sampled at pixel centres, only fitted where the width spans several pixels.
    const probes = line.filter((_, i) => i % 6 === 0);
    const predict = (fwhm: number) => {
      const a2 = (ALPHA * fwhm / scale) ** 2;
      return probes.map(p => {
        let s = 0;
        for (const i of lit) { const dx = i % N - p.x, dy = Math.floor(i / N) - p.y; s += before[i]! * 2 / (Math.PI * a2 * (1 + (dx * dx + dy * dy) / a2) ** 3); }
        return s;
      });
    };
    const observed = line.map(p => at(after, p));
    // The image without seeing already has the detector's narrowest profile, 1.6 pixels. The other one gets it here too:
    // then the two differ by the air's profile alone. (Widths of this profile do not add in squares: 3 % at 5 pixels.)
    const narrow = (ALPHA * 1.6) ** 2, AROUND = 40;
    const drawn = probes.map(p => {
      let s = 0;
      for (let y = Math.max(0, p.y - AROUND); y <= Math.min(N - 1, p.y + AROUND); y++)
        for (let x = Math.max(0, p.x - AROUND); x <= Math.min(N - 1, p.x + AROUND); x++)
          s += after[y * N + x]! * 2 / (Math.PI * narrow * (1 + ((x - p.x) ** 2 + (y - p.y) ** 2) / narrow) ** 3);
      return s;
    });
    // The width is in the shape alone: a small disc twinkles as a whole, and the wings may end outside the frame.
    const misfit = (fwhm: number) => {
      const model = predict(fwhm), gain = model.reduce((s, v, i) => s + v * drawn[i]!, 0) / model.reduce((s, v) => s + v * v, 0);
      return Math.sqrt(model.reduce((s, v, i) => s + (gain * v - drawn[i]!) ** 2, 0) / drawn.reduce((s, v) => s + v * v, 0));
    };
    let lo = 0.5, hi = 12;
    for (let k = 0; k < 18; k++) { const a = lo + (hi - lo) * 0.382, b = lo + (hi - lo) * 0.618; if (misfit(a) < misfit(b)) hi = b; else lo = a; }
    const fitted = (lo + hi) / 2, expected = 2 * Math.sin(seen.alt * Math.PI / 180) ** -0.6;
    const retina = Float64Array.from({ length: N * N }, (_, i) => after[i]! + seen.linear[2 * i + 1]!);
    const model = adaptation(retina);
    // Outward reach past the limb, arcseconds, where a quantity last exceeds a level.
    const reach = (value: (p: { x: number; y: number }) => number, level: number) =>
      line.reduce((r, p) => value(p) > level && p.d > 0 ? Math.max(r, (p.d - limb) * scale) : r, -Infinity);
    const grey = (p: { x: number; y: number }) => data[(p.y * info.width + p.x) * info.channels + 1]!;
    const white = (() => { let n = 0, lit8 = 0; for (let i = 0; i < N * N; i++) { const g = data[i * info.channels + 1]!; if (g >= 250) n++; if (g >= 32) lit8++; } return [n, lit8]; })();
    const exposure = seen.state[0]!;
    const row = {
      case: `${c.body} ${c.name}`, fov: c.fov, altitude: seen.alt, diameter: seen.diameter, phase: seen.phase, pixel: scale,
      fwhm: { expected, fitted, misfit: misfit(fitted), misfitExpected: misfit(expected) }, flux: energy[1]! / energy[0]!,
      luminance: { peakBefore, peak, background, fieldMean: mean, adapted: seen.state[1]!, model },
      exposed: { peak: peak * exposure, background: background * exposure, exposure },
      reachLinear: { half: reach(p => at(after, p), peak * .5), tenth: reach(p => at(after, p), peak * .1), hundredth: reach(p => at(after, p), peak * .01), thousandth: reach(p => at(after, p), peak * .001) },
      reachDisplay: { 8: reach(grey, 7), 32: reach(grey, 31), 64: reach(grey, 63), 128: reach(grey, 127), 250: reach(grey, 249) },
      pixels: { discLit: lit.length, white: white[0], over32: white[1] },
      line: line.map((p, i) => [p.d * scale, at(before, p), observed[i], grey(p)]),
    };
    rows.push(row);
    if (expected / scale >= FITTED_PX && !(Math.abs(fitted / expected - 1) <= WIDTH)) errors.push(`${row.case} ${c.fov}°: seeing ${fitted.toFixed(3)}″, the air's ${expected.toFixed(3)}″`);
    if (!(Math.abs(seen.state[1]! / model - 1) <= METER)) errors.push(`${row.case} ${c.fov}°: adapted to ${seen.state[1]} cd/m², the model ${model}`);
    whites.set(row.case, [...whites.get(row.case) ?? [], seen.state.slice(28, 31)]);
    if (seen.diameter / scale >= RESOLVED_PX && c.name !== 'day') peaks.set(row.case, [...peaks.get(row.case) ?? [], peak * exposure]);
    const f = (x: number) => Math.abs(x) >= 100 || x === 0 ? x.toFixed(0) : x.toPrecision(3);
    console.log(`${row.case} fov ${c.fov}° alt ${f(seen.alt)}° ⌀${f(seen.diameter)}″ phase ${f(seen.phase)}° ${f(scale)}″/px | FWHM ${f(expected)}″ fit ${f(fitted)}″ (${f(row.fwhm.misfit)}; ${f(row.fwhm.misfitExpected)}) flux ${row.flux.toFixed(4)}`
      + ` | L ${f(peakBefore)} → ${f(peak)} cd/m², sky ${f(background)}, field ${f(mean)}, adapted ${f(seen.state[1]!)} model ${f(model)} | exposed peak ${f(peak * exposure)} sky ${f(background * exposure)}`
      + ` | past limb linear 50/10/1/0.1%: ${Object.values(row.reachLinear).map(f).join(' ')}″ | display 8/32/64/128/250: ${Object.values(row.reachDisplay).map(f).join(' ')}″ | px lit ${lit.length} white ${white[0]} ≥32 ${white[1]}`);
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(`${out}/halo-${process.argv.slice(2).join('').replace(/\W+/g, '-')}.json`, JSON.stringify(rows));
for (const [name, own] of peaks)
  if (Math.max(...own) > Math.min(PEAK, STEADY * Math.min(...own))) errors.push(`${name}: the disc's exposure changes with the zoom: ${own.map(v => v.toFixed(2)).join(', ')}`);
for (const [name, own] of whites) {
  const spread = Math.max(...[0, 1, 2].map(i => Math.max(...own.map(w => w[i]!)) / Math.min(...own.map(w => w[i]!)) - 1));
  console.log(`${name}: CAT02 gains ${own[0]!.map(v => v.toFixed(3)).join(' ')}, spread ${spread.toExponential(1)} over ${own.length} zooms`);
  if (!(spread <= WHITE)) errors.push(`${name}: the eye's white changes with the zoom by ${(100 * spread).toFixed(1)} %`);
}
assert.ok(rows.length);
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
