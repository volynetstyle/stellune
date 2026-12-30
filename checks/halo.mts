// A zoom changes the scale of the image, never the world: what it must leave alone on a bright body, in three steps of
// one frame, the radiance before seeing, the radiance after it and the image on the display.
//  - seeing: its width, fitted by an independent convolution of the first with the profile, is the air's at every zoom, the
//    telescope that a narrow field is taken by (seeingLeft in src/render/state.ts) left out here. The discs are
//    even ones: a map is gathered at a few places of the profile, and check:planet-maps judges what that gives;
//  - eye: the adapted luminance is the published model on the retinal image (meter.wgsl), evaluated here in Float64 on
//    every pixel (retina.ts);
//  - halo: a resolved disc stays as light on the display from zoom to zoom, below white, so that its seeing does not swell.
//   node --experimental-strip-types checks/halo.mts [--shard=1/2]
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import { benign, launchChrome, openSky, root, startServer } from './browser.mts';
import { pool } from './pool.ts';
import { shard } from './shard.ts';

const N = 480,
  MID = N / 2;
interface Runtime {
  renderer: RenderState & Inspected;
  sky: Sky;
  state: { view: View; options: Options };
}
const CASES = [
  ...[0.2, 0.1, 0.05, 0.025, 0.0125].map((fov) => ({ name: 'high', body: 'venus', t: '2026-12-17T05:20:00Z', fov })),
  { name: 'low', body: 'venus', t: '2026-12-17T03:20:00Z', fov: 0.05 },
  { name: 'crescent', body: 'venus', t: '2026-11-20T04:30:00Z', fov: 0.05 },
  { name: 'day', body: 'venus', t: '2026-12-17T09:00:00Z', fov: 0.05 },
  ...[0.05, 0.025].map((fov) => ({ name: 'high', body: 'jupiter', t: '2026-01-14T23:30:00Z', fov })),
  // The seeing grows past any fixed sprite on the target.
  ...[0.01, 0.0025].map((fov) => ({ name: 'deep', body: 'uranus', t: '2026-11-25T23:30:00Z', fov })),
];
/** Relative error of the fitted width, where the profile spans enough pixels to be fitted. */
const WIDTH = 0.02,
  FITTED_PX = 5;
/** Relative error of the metered luminance: cells of 3 × 3 pixels and Gaussians against every pixel. */
const METER = 0.06;
/** The light of a resolved disc's brightest place on the display, largest over smallest at all its zooms, and its limit: 1 is white. */
const STEADY = 1.25,
  PEAK = 0.9,
  RESOLVED_PX = 80;
const out = `${root}checks/out`;
mkdirSync(out, { recursive: true });
/** The tone curve of display.wgsl: light on the display of an exposed luminance, 1 at white. */
const shown = (y: number) => (y * (1 + y / 144)) / (1 + y);
const { server, url } = await startServer(5231);
const browser = await launchChrome();
const model = pool<typeof import('./halo-model.ts')>(new URL('./halo-model.ts', import.meta.url));
const errors: string[] = [],
  rows: object[] = [],
  peaks = new Map<string, number[]>();
try {
  const page = await browser.newPage({ viewport: { width: N, height: N }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  await openSky(
    page,
    `${url}?t=${CASES[0]!.t}&lat=0&lon=0&terrain=0&land=field&labels=0&rate=0&milkyway=0&look=venus&fov=1`,
  );
  await page.addStyleTag({ content: 'body *:not(#sky):not(:has(#sky)) { visibility: hidden !important }' });
  type Case = (typeof CASES)[number];
  /** The image without the air's seeing or with it, once the eye has settled on it. */
  const draw = (c: Case, seeing: number) =>
    page.evaluate(
      async ({ c, seeing, N }) => {
        const s = (window as unknown as { stellune: Runtime & { show(q: string): Promise<void> } }).stellune;
        holdFrames(false);
        s.state.options = { ...s.state.options, seeing, adaptive: false, planetMaps: false };
        await s.show(`t=${c.t}&look=${c.body}&fov=${c.fov}&terrain=0&labels=0&milkyway=0&rate=0`);
        holdFrames(true);
        // The eye settles on what it is shown: a second a frame, thirty time constants.
        for (let i = 0; i < 12; i++) s.renderer.render(s.sky, s.state.view, s.state.options, 1, 100, 1);
        const [p, q, a] = await Promise.all([
          s.renderer.readScene(0, 0, N, N, 'points'),
          s.renderer.readScene(0, 0, N, N, 'scene'),
          s.renderer.readAdaptation(),
        ]);
        const body = s.sky.planets.find((x) => x.name === c.body)!;
        const dir = s.renderer.apparent(body.direction);
        const { right, up } = (s.renderer as unknown as { frame: { view: { right: number[]; up: number[] } } }).frame
          .view;
        const dot = (u: readonly number[], v: readonly number[]) => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!;
        const each = (value: (i: number) => number) => Float32Array.from({ length: N * N }, (_, i) => value(4 * i));
        return {
          /** Luminance of the bodies and of the sky behind them, and X and Z of both. */
          disc: each((i) => p.data[i + 1]! / a[0]!),
          behind: each((i) => q.data[i + 1]! / a[13]!),
          x: each((i) => p.data[i]! / a[0]! + q.data[i]! / a[13]!),
          z: each((i) => p.data[i + 2]! / a[0]! + q.data[i + 2]! / a[13]!),
          state: [...a],
          alt: (Math.asin(dir[2]) * 180) / Math.PI,
          diameter: 2 * body.angularRadius * 206265,
          phase: (body.phaseAngle * 180) / Math.PI,
          light: [dot(body.toSun, right), dot(body.toSun, up)],
        };
      },
      { c, seeing, N },
    );
  type Seen = Awaited<ReturnType<typeof draw>>;
  const judge = async (c: Case, { disc: before }: Seen, seen: Seen, image: Buffer) => {
    const { data, info } = await sharp(image).raw().toBuffer({ resolveWithObject: true });
    const scale = (c.fov * 3600) / N; // arcseconds per pixel
    const { disc: after, behind } = seen;
    let mean = 0,
      background = Infinity,
      energy = [0, 0];
    for (let i = 0; i < N * N; i++) {
      mean += (after[i]! + behind[i]!) / (N * N);
      background = Math.min(background, behind[i]!);
      energy = [energy[0]! + before[i]!, energy[1]! + after[i]!];
    }
    const peakBefore = before.reduce((a, b) => Math.max(a, b)),
      peak = after.reduce((a, b) => Math.max(a, b));
    // The line through the disc's centre toward the light, out past the bright limb.
    const l = Math.hypot(seen.light[0]!, seen.light[1]!),
      ux = seen.light[0]! / l,
      uy = -seen.light[1]! / l;
    const limb = seen.diameter / 2 / scale;
    const line: { d: number; x: number; y: number }[] = [];
    for (let d = -MID; d < MID - 1; d++) {
      const x = Math.floor(MID + ux * d),
        y = Math.floor(MID + uy * d);
      if (x >= 0 && y >= 0 && x < N && y < N) line.push({ d: (x + 0.5 - MID) * ux + (y + 0.5 - MID) * uy, x, y });
    }
    const at = (a: Float32Array, p: { x: number; y: number }) => a[p.y * N + p.x]!;
    const lit = before.reduce((n, v) => n + (v > 0 ? 1 : 0), 0);
    const observed = line.map((p) => at(after, p));
    const expected = 2 * Math.sin((seen.alt * Math.PI) / 180) ** -0.6;
    const probes = line.filter((_, i) => i % 6 === 0);
    const [{ fitted, misfit, misfitExpected }, luminance] = await Promise.all([
      model.run('seeing', before, after, N, scale, probes, expected),
      model.run(
        'adapted',
        seen.x,
        after.map((v, i) => v + behind[i]!),
        seen.z,
        N,
      ),
    ]);
    // Outward reach past the limb, arcseconds, where a quantity last exceeds a level.
    const reach = (value: (p: { x: number; y: number }) => number, level: number) =>
      line.reduce((r, p) => (value(p) > level && p.d > 0 ? Math.max(r, (p.d - limb) * scale) : r), -Infinity);
    const grey = (p: { x: number; y: number }) => data[(p.y * info.width + p.x) * info.channels + 1]!;
    const white = (() => {
      let n = 0,
        lit8 = 0;
      for (let i = 0; i < N * N; i++) {
        const g = data[i * info.channels + 1]!;
        if (g >= 250) n++;
        if (g >= 32) lit8++;
      }
      return [n, lit8];
    })();
    const exposure = seen.state[0]!;
    const row = {
      case: `${c.body} ${c.name}`,
      fov: c.fov,
      altitude: seen.alt,
      diameter: seen.diameter,
      phase: seen.phase,
      pixel: scale,
      fwhm: { expected, fitted, misfit, misfitExpected },
      flux: energy[1]! / energy[0]!,
      luminance: { peakBefore, peak, background, fieldMean: mean, adapted: seen.state[1]!, model: luminance },
      exposed: { peak: peak * exposure, shown: shown(peak * exposure), background: background * exposure, exposure },
      reachLinear: {
        half: reach((p) => at(after, p), peak * 0.5),
        tenth: reach((p) => at(after, p), peak * 0.1),
        hundredth: reach((p) => at(after, p), peak * 0.01),
        thousandth: reach((p) => at(after, p), peak * 0.001),
      },
      reachDisplay: {
        8: reach(grey, 7),
        32: reach(grey, 31),
        64: reach(grey, 63),
        128: reach(grey, 127),
        250: reach(grey, 249),
      },
      pixels: { discLit: lit, white: white[0], over32: white[1] },
      line: line.map((p, i) => [p.d * scale, at(before, p), observed[i], grey(p)]),
    };
    rows.push(row);
    if (expected / scale >= FITTED_PX && !(Math.abs(fitted / expected - 1) <= WIDTH))
      errors.push(`${row.case} ${c.fov}°: seeing ${fitted.toFixed(3)}″, the air's ${expected.toFixed(3)}″`);
    if (!(Math.abs(seen.state[1]! / luminance - 1) <= METER))
      errors.push(`${row.case} ${c.fov}°: adapted to ${seen.state[1]} cd/m², the model ${luminance}`);
    if (seen.diameter / scale >= RESOLVED_PX && c.name !== 'day')
      peaks.set(row.case, [...(peaks.get(row.case) ?? []), shown(peak * exposure)]);
    const f = (x: number) => (Math.abs(x) >= 100 || x === 0 ? x.toFixed(0) : x.toPrecision(3));
    console.log(
      `${row.case} fov ${c.fov}° alt ${f(seen.alt)}° ⌀${f(seen.diameter)}″ phase ${f(seen.phase)}° ${f(scale)}″/px | FWHM ${f(expected)}″ fit ${f(fitted)}″ (${f(row.fwhm.misfit)}; ${f(row.fwhm.misfitExpected)}) flux ${row.flux.toFixed(4)}` +
        ` | L ${f(peakBefore)} → ${f(peak)} cd/m², sky ${f(background)}, field ${f(mean)}, adapted ${f(seen.state[1]!)} model ${f(luminance)} | exposed peak ${f(peak * exposure)} shown ${f(shown(peak * exposure))} sky ${f(background * exposure)}` +
        ` | past limb linear 50/10/1/0.1%: ${Object.values(row.reachLinear).map(f).join(' ')}″ | display 8/32/64/128/250: ${Object.values(row.reachDisplay).map(f).join(' ')}″ | px lit ${lit} white ${white[0]} ≥32 ${white[1]}`,
    );
  };
  // While one case is judged, the next is drawn.
  let judged = Promise.resolve();
  for (const c of shard(CASES)) {
    const without = await draw(c, 0),
      seen = await draw(c, 2),
      image = await page.screenshot({ path: `${out}/halo-${c.body}-${c.name}-${c.fov}.png` });
    await judged;
    judged = judge(c, without, seen, image);
  }
  await judged;
} finally {
  await model.close();
  await browser.close();
  await server.close();
}
writeFileSync(`${out}/halo-${process.argv.slice(2).join('').replace(/\W+/g, '-')}.json`, JSON.stringify(rows));
for (const [name, own] of peaks)
  if (Math.max(...own) > Math.min(PEAK, STEADY * Math.min(...own)))
    errors.push(
      `${name}: the disc's light on the display changes with the zoom: ${own.map((v) => v.toFixed(2)).join(', ')}`,
    );
assert.ok(rows.length);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
