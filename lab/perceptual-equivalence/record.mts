// The skies of step 1 as the renderer has them: the light behind a body, cd/m², and the exposure of the display, at a few
// fields. No picture is taken.
//   node --experimental-strip-types lab/perceptual-equivalence/record.mts venus|jupiter|sirius|vega|night
import { mkdirSync, writeFileSync } from 'node:fs';
import { benign, launchChrome, openSky, root, startServer } from '../../checks/browser.mts';

/** Those of ../daylight-visibility/twilight.mts, and nights: deep twilight, no Moon, a full Moon high up. */
const SKIES: Record<string, string[]> = {
  venus: ['04:39:30', '04:17:45', '03:56:00', '03:42:45', '03:29:45', '03:16:45'].map(
    (t) => `t=2026-12-17T${t}Z&lat=0&lon=30&h=0&look=venus`,
  ),
  jupiter: ['17:15:00', '17:35:45', '17:56:45', '18:09:15', '18:21:45', '18:34:15'].map(
    (t) => `t=2027-05-06T${t}Z&lat=0&lon=0&h=0&look=jupiter`,
  ),
  sirius: ['17:30:30', '17:50:45', '18:10:45', '18:22:45', '18:34:45', '18:46:45'].map(
    (t) => `t=2027-03-08T${t}Z&lat=0&lon=0&h=0&look=sirius`,
  ),
  vega: ['17:20:30', '17:43:30', '18:06:30', '18:20:30', '18:34:30', '18:48:30'].map(
    (t) => `t=2026-09-11T${t}Z&lat=30&lon=0&h=0&look=vega`,
  ),
  night: [
    't=2026-09-11T19:03:00Z&lat=30&lon=0&h=0&look=vega',
    't=2026-09-11T19:20:00Z&lat=30&lon=0&h=0&look=vega',
    't=2026-09-11T21:00:00Z&lat=30&lon=0&h=0&look=vega',
    't=2027-03-08T21:00:00Z&lat=0&lon=0&h=0&look=sirius',
    't=2026-09-26T21:30:00Z&lat=30&lon=0&h=0&look=vega',
    't=2026-12-24T00:00:00Z&lat=0&lon=0&h=0&look=sirius',
  ],
};
const FIELDS = [120, 70, 30, 20, 14, 10, 5, 3, 1];
const which = process.argv[2] ?? '',
  skies = SKIES[which];
if (!skies) throw new Error('Which skies?');
const out = `${root}checks/out/perceptual-equivalence`;
mkdirSync(out, { recursive: true });

const { server, url } = await startServer(5186);
const browser = await launchChrome();
const errors: string[] = [],
  rows: { sky: string; sun: number; moon: number; fov: number; background: number; exposure: number }[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 200, height: 1080 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  const base = 'rate=0&terrain=0&labels=0';
  await openSky(page, `${url}?${skies[0]}&${base}&fov=70`);
  for (const sky of skies)
    for (const fov of FIELDS) {
      const r = await page.evaluate(async (query) => {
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
            };
          }
        ).stellune;
        const frame = () => new Promise(requestAnimationFrame);
        holdFrames(false);
        await s.show(query);
        s.renderer.invalidateSky();
        do await frame();
        while (s.renderer.skyMap.stands);
        s.renderer.readapt();
        for (let i = 0; i < 4; i++) await frame();
        holdFrames(true);
        const canvas = document.getElementById('sky') as HTMLCanvasElement,
          size = 41;
        const [a, scene] = await Promise.all([
          s.renderer.readAdaptation(),
          s.renderer.readScene(canvas.width / 2 - 20, canvas.height / 2 - 20, size, size, 'scene'),
        ]);
        let sum = 0;
        for (let i = 0; i < size * size; i++) sum += scene.data[4 * i + 1]!;
        return {
          background: sum / (size * size) / a[13]!,
          exposure: a[0]!,
          sun: (Math.asin(s.sky.sun.direction[2]!) * 180) / Math.PI,
          moon: (Math.asin(s.sky.moon.direction[2]!) * 180) / Math.PI,
        };
      }, `${sky}&${base}&fov=${fov}`);
      if (!(r.background > 0 && r.exposure > 0)) throw new Error('No light');
      rows.push({ sky, fov, ...r });
      console.log(
        `RECORD ${which} Sun ${r.sun.toFixed(1)}° Moon ${r.moon.toFixed(0)}° ${fov}° | ${r.background.toPrecision(3)} cd/m², ` +
          `exposure ${r.exposure.toPrecision(3)}, shown at ${(r.background * r.exposure).toFixed(3)}`,
      );
    }
} finally {
  await browser.close();
  await server.close();
  writeFileSync(`${out}/${which}.json`, JSON.stringify(rows, null, 1));
}
for (const e of errors) console.log('page error:', e);
if (errors.length) process.exit(1);
