// Venus by day: over the eye's threshold in the sky, and in the picture? The rules are in README.md.
//   node --experimental-strip-types lab/daylight-visibility/run.mts [kyiv|equator]
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { benign, launchChrome, openSky, root, startServer } from '../../checks/browser.mts';
import { margin } from '../../src/app/objects/sight.ts';
import { centrePixelAngle } from '../../src/render/projection.ts';

const LIMIT = 6.5,
  SEEN = 0.5,
  WHITES = [200, 80, 400],
  HEIGHT = 1080,
  WIDTH = 400,
  DEG = Math.PI / 180;
/** REFERENCE_PIXEL of src/render/display.ts. */
const PIXEL = 2 * Math.atan(0.5 / (96 * 28));
const SCENES: Record<string, string> = {
  kyiv: 't=2026-12-17T09:00:00Z&lat=50.45&lon=30.52&h=150',
  equator: 't=2026-12-17T09:00:00Z&lat=0&lon=30&h=0',
};
/** Radius, pixels, within which its light is summed, the ring of sky around it, and the frames averaged. */
const FIELDS = [
  { fov: 70, radius: 3, ring: [7, 12], frames: 64 },
  { fov: 30, radius: 3, ring: [7, 12], frames: 48 },
  { fov: 10, radius: 4, ring: [9, 14], frames: 16 },
  { fov: 3, radius: 9, ring: [14, 19], frames: 8 },
] as const;
const PATCH = 41,
  ASIDE = 60;

const only = process.argv[2];
const scenes = Object.entries(SCENES).filter(([name]) => !only || name === only);
if (!scenes.length) throw new Error(`No scene ${only}`);
const out = `${root}checks/out/daylight-visibility`;
mkdirSync(out, { recursive: true });

const decode = (code: number) => {
  const v = code / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const middle = (PATCH - 1) / 2;
const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
/** What stands over the sky within the radius, summed, and that sky, from the ring. */
function over(values: ArrayLike<number>, radius: number, [inner, outer]: readonly [number, number]) {
  const ring: number[] = [],
    disc: number[] = [];
  for (let y = 0; y < PATCH; y++)
    for (let x = 0; x < PATCH; x++) {
      const r = Math.hypot(x - middle, y - middle),
        v = values[y * PATCH + x]!;
      if (r <= radius) disc.push(v);
      else if (r >= inner && r <= outer) ring.push(v);
    }
  const sky = mean(ring);
  return { sky, sum: disc.reduce((s, v) => s + v - sky, 0), peak: Math.max(...disc) - sky };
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
  const base = 'rate=0&terrain=0&labels=0&look=venus';
  await openSky(page, `${url}?${scenes[0]![1]}&${base}&fov=70`);
  await page.addStyleTag({ content: '* { visibility: hidden !important } #sky { visibility: visible !important }' });
  for (const [name, place] of scenes) {
    for (const { fov, radius, ring, frames } of FIELDS) {
      const r = await page.evaluate(
        async ({ query, patch }) => {
          type V = { direction: number[] };
          const s = (
            window as unknown as {
              stellune: {
                renderer: {
                  readAdaptation(): Promise<Float32Array>;
                  readScene(x: number, y: number, w: number, h: number, t: string): Promise<{ data: Float32Array }>;
                };
                show(q: string): Promise<void>;
                sky: { sun: V; planets: (V & { name: string })[] };
                state: { view: { fov: number }; options: { eye: boolean } };
              };
            }
          ).stellune;
          holdFrames(false);
          await s.show(query);
          for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
          holdFrames(true);
          const { width, height } = document.getElementById('sky') as HTMLCanvasElement;
          // The view's centre is a corner of four pixels: the brightest pixel near it is the middle of the patch.
          const near = 12,
            x0 = width / 2 - near,
            y0 = height / 2 - near;
          const about = (await s.renderer.readScene(x0, y0, 2 * near, 2 * near, 'points')).data;
          let best = 0;
          for (let i = 1; i < about.length / 4; i++) if (about[4 * i + 1]! > about[4 * best + 1]!) best = i;
          const x = x0 + (best % (2 * near)) - (patch - 1) / 2,
            y = y0 + Math.floor(best / (2 * near)) - (patch - 1) / 2;
          const [a, scene, points] = await Promise.all([
            s.renderer.readAdaptation(),
            s.renderer.readScene(x, y, patch, patch, 'scene'),
            s.renderer.readScene(x, y, patch, patch, 'points'),
          ]);
          const venus = s.sky.planets.find((p) => p.name.toLowerCase() === 'venus')!.direction,
            sun = s.sky.sun.direction;
          const luminance = (t: { data: Float32Array }, exposure: number) =>
            Array.from({ length: patch * patch }, (_, i) => t.data[4 * i + 1]! / exposure);
          return {
            x,
            y,
            width,
            height,
            eye: s.state.options.eye,
            fov: s.state.view.fov,
            scene: luminance(scene, a[13]!),
            points: luminance(points, a[0]!),
            sunElevation: Math.asin(sun[2]!),
            elevation: Math.asin(venus[2]!),
            distance: Math.acos(sun.reduce((d, v, i) => d + v * venus[i]!, 0)),
          };
        },
        { query: `${place}&${base}&fov=${fov}`, patch: PATCH },
      );
      if (r.width !== WIDTH || r.height !== HEIGHT || r.eye) throw new Error(`Another canvas or eye: ${r.width} × ${r.height}`);
      const lux = r.points.reduce((s, v) => s + v, 0) * centrePixelAngle(r.fov, r.height) ** 2,
        background = mean(r.scene),
        sky = margin(lux, background, LIMIT);

      const clip = { x: r.x, y: r.y, width: PATCH + ASIDE, height: PATCH };
      const shots: string[] = [],
        venus: ReturnType<typeof over>[] = [],
        empty: ReturnType<typeof over>[] = [],
        codes: number[] = new Array<number>(PATCH * PATCH).fill(0);
      for (let i = 0; i < frames; i++) {
        await page.evaluate(async () => {
          holdFrames(false);
          for (let k = 0; k < 2; k++) await new Promise(requestAnimationFrame);
          holdFrames(true);
        });
        const shot = await page.screenshot({ clip });
        const { data } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        shots.push(data.toString('base64'));
        const linear = (from: number) =>
          Array.from({ length: PATCH * PATCH }, (_, k) => {
            const at = 3 * (Math.floor(k / PATCH) * (PATCH + ASIDE) + (k % PATCH) + from);
            if (!from) codes[k]! += data[at + 1]! / frames;
            return 0.2126729 * decode(data[at]!) + 0.7151522 * decode(data[at + 1]!) + 0.072175 * decode(data[at + 2]!);
          });
        venus.push(over(linear(0), radius, ring));
        empty.push(over(linear(ASIDE), radius, ring));
      }
      const stat = (v: { sum: number }[]) => {
        const m = mean(v.map((s) => s.sum));
        return { sum: m, error: Math.sqrt(mean(v.map((s) => (s.sum - m) ** 2)) / (v.length - 1)) };
      };
      const shown = stat(venus),
        nothing = stat(empty),
        screenSky = mean(venus.map((s) => s.sky));
      // No light at all is as far under the threshold as can be told.
      const onScreen = (white: number, sum = shown.sum) =>
        margin(Math.max(sum, 1e-9) * white * PIXEL ** 2, screenSky * white, LIMIT);
      const margins = WHITES.map((white) => onScreen(white)),
        highest = onScreen(WHITES[0]!, shown.sum + 2 * shown.error),
        control = nothing.sum / nothing.error;
      const row = {
        scene: name,
        fov,
        sunElevation: r.sunElevation / DEG,
        elevation: r.elevation / DEG,
        distance: r.distance / DEG,
        lux,
        background,
        sky,
        contrast: Math.max(...r.points) / background,
        codes: over(codes, radius, ring).peak,
        skyCode: over(codes, radius, ring).sky,
        shown,
        margins: Object.fromEntries(WHITES.map((white, i) => [white, margins[i]])),
        highest,
        control,
        distinct: new Set(shots).size,
        frames,
        verdict: { sky: sky >= SEEN, screen: margins[0]! >= SEEN },
      };
      rows.push(row);
      if (!(Math.abs(control) <= 4) || row.distinct < 2 || (fov === 3 && !row.verdict.screen)) broken = true;
      const f = (v: number, d = 2) => v.toFixed(d);
      console.log(
        `${name} ${fov}° | Sun ${f(row.sunElevation, 1)}° Venus ${f(row.elevation, 1)}° apart ${f(row.distance, 1)}° | ` +
          `${lux.toExponential(2)} lx on ${f(background, 0)} cd/m²: sky ${f(sky)} mag ${row.verdict.sky ? 'SEEN' : 'not seen'} | ` +
          `peak +${f(100 * row.contrast)} % → +${f(row.codes)} of 255 on ${f(row.skyCode, 0)} | ` +
          `screen ${margins.map((m, i) => `${f(m)} (${WHITES[i]})`).join(' ')}, at most ${f(highest)}: ${row.verdict.screen ? 'SEEN' : 'not seen'} | ` +
          `light ${shown.sum.toExponential(2)} ± ${shown.error.toExponential(1)}, empty sky ${f(control, 1)} σ, ${row.distinct}/${frames} frames differ`,
      );
      writeFileSync(`${out}/${name}-${fov}.png`, await page.screenshot());
    }
  }
} finally {
  await browser.close();
  await server.close();
  writeFileSync(`${out}/${only ?? 'all'}.json`, JSON.stringify(rows, null, 1));
}
for (const e of errors) console.log('page error:', e);
if (broken) console.log('NO VERDICT: a control failed');
if (errors.length || broken) process.exit(1);
