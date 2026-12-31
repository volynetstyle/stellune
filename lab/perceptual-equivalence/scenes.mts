// New skies for H3 (README.md): each body measured in the picture as in ../daylight-visibility/twilight.mts, and the light of
// the sky with the exposure of the display at more fields.
//   node --experimental-strip-types lab/perceptual-equivalence/scenes.mts <pair>
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { benign, launchChrome, openSky, root, startServer } from '../../checks/browser.mts';
import { margin } from '../../src/app/objects/sight.ts';
import { centrePixelAngle } from '../../src/render/projection.ts';

const LIMIT = 6.5,
  /** The card's own: by day, and under a sky darker than DAY, cd/m² (src/app/objects/sight.ts). */
  SEEN = 0.5,
  SEEN_DARK = -0.3,
  DAY = 100,
  WHITES = [200, 80, 400],
  HEIGHT = 1080,
  WIDTH = 400,
  DEG = Math.PI / 180;
/** REFERENCE_PIXEL of src/render/display.ts. */
const PIXEL = 2 * Math.atan(0.5 / (96 * 28));
const HAZE = 'lat=0&lon=30&h=0&aod=0.3&look=venus',
  MOON = 'lat=30&lon=0&h=0&look=vega',
  NORTH = 'lat=60&lon=0&h=0',
  SOUTH = 'lat=-45&lon=0&h=0&look=canopus',
  MOUNTAIN = 'lat=-24.6272&lon=-70.4042&h=2635&look=jupiter',
  KYIV = 'lat=50&lon=30&h=150';
const SCENES: Record<string, string[]> = {
  haze: [`t=2026-12-17T04:09:00Z&${HAZE}`, `t=2026-12-17T03:47:00Z&${HAZE}`],
  mixed: [`t=2026-12-17T03:36:30Z&${HAZE}`, `t=2027-06-10T23:17:00Z&${NORTH}&look=vega`],
  moon: [`t=2026-09-26T18:06:30Z&${MOON}`, `t=2026-09-26T18:20:00Z&${MOON}`],
  north: [`t=2027-06-10T20:33:30Z&${NORTH}&look=arcturus`, `t=2027-06-10T22:10:00Z&${NORTH}&look=arcturus`],
  south: [`t=2027-02-08T19:03:30Z&${SOUTH}`, `t=2027-02-08T19:37:30Z&${SOUTH}`],
  mountain: [`t=2027-05-06T20:30:30Z&${MOUNTAIN}`, `t=2027-05-06T22:11:30Z&${MOUNTAIN}`],
  kyiv: [`t=2027-03-08T16:19:00Z&${KYIV}&look=capella`, `t=2027-05-06T23:33:00Z&${KYIV}&look=arcturus`],
};
/** Radius, pixels, within which its light is summed, the ring of sky around it, and the frames averaged. */
const FIELDS = [
  { fov: 70, radius: 3, ring: [7, 12], frames: 64 },
  { fov: 30, radius: 3, ring: [7, 12], frames: 32 },
  { fov: 10, radius: 4, ring: [9, 14], frames: 16 },
  { fov: 3, radius: 9, ring: [14, 19], frames: 8 },
] as const;
/** Fields at which the exposure alone is read. */
const MORE = [120, 20, 14, 5, 1];
const PATCH = 41,
  ASIDE = 60,
  REACH = 8;

const pair = process.argv[2] ?? '',
  scenes = SCENES[pair];
if (!scenes) throw new Error('Which pair of scenes?');
const out = `${root}checks/out/perceptual-equivalence`;
mkdirSync(out, { recursive: true });

const decode = (code: number) => {
  const v = code / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const middle = (PATCH - 1) / 2;
const fromMiddle = (k: number) => Math.hypot((k % PATCH) - middle, Math.floor(k / PATCH) - middle);
const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
/** What stands over the sky within the radius, summed, and that sky, from the ring. */
function over(values: number[], radius: number, [inner, outer]: readonly [number, number]) {
  const sky = mean(values.filter((_, k) => fromMiddle(k) >= inner && fromMiddle(k) <= outer)),
    disc = values.filter((_, k) => fromMiddle(k) <= radius);
  return { sky, sum: disc.reduce((s, v) => s + v - sky, 0), peak: Math.max(...disc) - sky };
}
/** The mean over the frames and its error. */
function stat(v: { sum: number }[]) {
  const sum = mean(v.map((s) => s.sum));
  return { sum, error: Math.sqrt(mean(v.map((s) => (s.sum - sum) ** 2)) / (v.length - 1)) };
}

const { server, url } = await startServer(5186);
const browser = await launchChrome();
const errors: string[] = [],
  rows: object[] = [];
let broken = false;
try {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  const query = (scene: string, fov: number) => `${scene}&rate=0&terrain=0&labels=0&fov=${fov}`;
  await openSky(page, `${url}?${query(scenes[0]!, 70)}`);
  await page.addStyleTag({ content: '* { visibility: hidden !important } #sky { visibility: visible !important }' });
  for (const scene of scenes) {
    const body = /look=(\w+)/.exec(scene)![1]!;
    let widest = NaN;
    for (const { fov, radius, ring, frames } of [
      ...FIELDS,
      ...MORE.map((fov) => ({ fov, radius: 0, ring: [0, 0] as const, frames: 0 })),
    ]) {
      const r = await page.evaluate(
        async ({ query, patch, aside }) => {
          const s = (
            window as unknown as {
              stellune: {
                renderer: {
                  readAdaptation(): Promise<Float32Array>;
                  readScene(x: number, y: number, w: number, h: number, t: string): Promise<{ data: Float32Array }>;
                  readapt(): void;
                  invalidateSky(): void;
                  skyMap: { stands: boolean };
                };
                show(q: string): Promise<void>;
                sky: { sun: { direction: number[] }; moon: { direction: number[] } };
                state: { view: { fov: number; elevation: number }; options: { eye: boolean } };
              };
            }
          ).stellune;
          const frame = () => new Promise(requestAnimationFrame);
          holdFrames(false);
          await s.show(query);
          s.renderer.invalidateSky();
          // Until its own sky is there, a frame shows the nearest that was kept.
          do await frame();
          while (s.renderer.skyMap.stands);
          // An eye at rest under this sky, and not on its way from the last one.
          s.renderer.readapt();
          for (let i = 0; i < 4; i++) await frame();
          holdFrames(true);
          const { width, height } = document.getElementById('sky') as HTMLCanvasElement;
          // The view's centre is a corner of four pixels: the brightest pixel near it is the middle of the patch.
          const near = 6,
            x0 = width / 2 - near,
            y0 = height / 2 - near;
          const about = (await s.renderer.readScene(x0, y0, 2 * near, 2 * near, 'points')).data;
          let best = 0;
          for (let i = 1; i < about.length / 4; i++) if (about[4 * i + 1]! > about[4 * best + 1]!) best = i;
          const x = x0 + (best % (2 * near)) - (patch - 1) / 2,
            y = y0 + Math.floor(best / (2 * near)) - (patch - 1) / 2;
          // The empty patch: the place beside it with the least light of stars.
          const places = [
            [aside, 0],
            [-aside, 0],
            [0, aside],
            [0, -aside],
          ] as const;
          const stars: number[] = [];
          for (const [dx, dy] of places) {
            const { data } = await s.renderer.readScene(x + dx, y + dy, patch, patch, 'points');
            stars.push(data.reduce((sum, v, i) => (i % 4 === 1 ? sum + v : sum), 0));
          }
          const [a, scene, points] = await Promise.all([
            s.renderer.readAdaptation(),
            s.renderer.readScene(x, y, patch, patch, 'scene'),
            s.renderer.readScene(x, y, patch, patch, 'points'),
          ]);
          const luminance = (t: { data: Float32Array }, exposure: number) =>
            Array.from({ length: patch * patch }, (_, i) => t.data[4 * i + 1]! / exposure);
          return {
            x,
            y,
            empty: places[stars.indexOf(Math.min(...stars))]!,
            width,
            height,
            eye: s.state.options.eye,
            exposure: a[0]!,
            fov: s.state.view.fov,
            elevation: s.state.view.elevation,
            scene: luminance(scene, a[13]!),
            points: luminance(points, a[0]!),
            sun: Math.asin(s.sky.sun.direction[2]!),
            moon: Math.asin(s.sky.moon.direction[2]!),
          };
        },
        { query: query(scene, fov), patch: PATCH, aside: ASIDE },
      );
      if (r.width !== WIDTH || r.height !== HEIGHT || r.eye)
        throw new Error(`Another canvas or eye: ${r.width} × ${r.height}`);
      const light = r.points.reduce((s, v, k) => (fromMiddle(k) <= REACH ? s + v : s), 0),
        lux = light * centrePixelAngle(r.fov, r.height) ** 2,
        background = mean(r.scene),
        sky = margin(lux, background, LIMIT),
        least = background > DAY ? SEEN : SEEN_DARK;
      if (fov === 70) widest = background;
      const sky0 = { scene, body, fov, sun: r.sun / DEG, moon: r.moon / DEG, background, exposure: r.exposure };
      if (!(background > 0 && r.exposure > 0)) throw new Error('No light');
      if (!frames) {
        rows.push(sky0);
        continue;
      }

      // One picture holds both patches.
      const [dx, dy] = r.empty,
        left = Math.min(0, dx),
        top = Math.min(0, dy),
        wide = PATCH + Math.abs(dx),
        clip = { x: r.x + left, y: r.y + top, width: wide, height: PATCH + Math.abs(dy) };
      const shots = new Set<string>(),
        found: ReturnType<typeof over>[] = [],
        beside: ReturnType<typeof over>[] = [],
        codes = new Array<number>(PATCH * PATCH).fill(0);
      for (let i = 0; i < frames; i++) {
        await page.evaluate(async () => {
          holdFrames(false);
          for (let k = 0; k < 2; k++) await new Promise(requestAnimationFrame);
          holdFrames(true);
        });
        const { data, info } = await sharp(await page.screenshot({ clip }))
          .removeAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        if (info.width !== wide) throw new Error('Another size of the picture');
        shots.add(data.toString('base64'));
        const at = (k: number, x: number, y: number) => 3 * ((y + Math.floor(k / PATCH)) * wide + x + (k % PATCH));
        const linear = (x: number, y: number) =>
          codes.map((_, k) => {
            const p = at(k, x, y);
            return 0.2126729 * decode(data[p]!) + 0.7151522 * decode(data[p + 1]!) + 0.072175 * decode(data[p + 2]!);
          });
        found.push(over(linear(-left, -top), radius, ring));
        beside.push(over(linear(dx - left, dy - top), radius, ring));
        for (let k = 0; k < codes.length; k++) codes[k]! += data[at(k, -left, -top) + 1]! / frames;
      }
      const shown = stat(found),
        nothing = stat(beside),
        control = nothing.sum / nothing.error,
        screenSky = mean(found.map((s) => s.sky)),
        green = over(codes, radius, ring);
      // No light at all is as far under the threshold as can be told.
      const onScreen = (white: number, sum = shown.sum) =>
        margin(Math.max(sum, 1e-9) * white * PIXEL ** 2, screenSky * white, LIMIT);
      const margins = WHITES.map((white) => onScreen(white)),
        lowest = onScreen(WHITES[0]!, shown.sum - 2 * shown.error),
        highest = onScreen(WHITES[0]!, shown.sum + 2 * shown.error);
      const verdict = { sky: sky >= least, screen: margins[0]! >= least },
        bad: string[] = [];
      if (Math.abs(control) > 4 && Math.abs(nothing.sum) > 0.05 * Math.abs(shown.sum)) bad.push('the empty patch');
      if (shots.size < 2) bad.push('one frame only');
      if (fov === 30 && Math.abs(background / widest - 1) > 0.05) bad.push('the sky was not ready');
      if (fov === 3 && verdict.sky && !verdict.screen) bad.push('not in the picture at 3°');
      if (bad.length) broken = true;
      rows.push({
        ...sky0,
        elevation: r.elevation / DEG,
        lux,
        least,
        sky,
        contrast: Math.max(...r.points) / background,
        codes: green.peak,
        skyCode: green.sky,
        shown,
        nothing,
        margins: Object.fromEntries(WHITES.map((white, i) => [white, margins[i]])),
        lowest,
        highest,
        verdict,
        bad,
      });
      const f = (v: number, d = 2) => v.toFixed(d);
      console.log(
        `RESULT ${pair} ${body} Sun ${f(r.sun / DEG, 1)}° ${fov}° | at ${f(r.elevation / DEG, 0)}°, Moon ${f(r.moon / DEG, 0)}° | ` +
          `${lux.toExponential(2)} lx on ${background.toPrecision(3)} cd/m²: sky ${f(sky)} ${verdict.sky ? 'SEEN' : 'not'} | ` +
          `+${f(green.peak)} of 255 on ${f(green.sky, 0)} | screen ${margins.map((m) => f(m)).join(' ')} ` +
          `(${f(lowest)} to ${f(highest)}) ${verdict.screen ? 'SEEN' : 'not'} | empty ${f(control, 1)} σ` +
          bad.map((b) => ` | CONTROL: ${b}`).join(''),
      );
    }
  }
} finally {
  await browser.close();
  await server.close();
  writeFileSync(`${out}/new-${pair}.json`, JSON.stringify(rows, null, 1));
}
for (const e of errors) console.log('page error:', e);
if (broken) console.log('A control failed: no verdict from its scene');
if (errors.length || broken) process.exit(1);
