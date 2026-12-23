// What the passes of a frame take on the software GPU, in the views that the checks draw most.
import { launchChrome, startServer } from './browser.mts';
import { SCENES } from './scenes.mts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { Sky } from '../src/astro/sky.ts';
import type { Options } from '../src/render/state.ts';
import type { View } from '../src/render/projection.ts';

interface App { stellune: { renderer: RenderState & Inspected; sky: Sky; state: { options: Options; view: View }; show(q: string): Promise<void> } }
const { server, url } = await startServer(5250);
const browser = await launchChrome();
const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
await page.goto(`${url}?t=2026-08-12T22:30:00Z&az=0&el=0&fov=60&eye=1&labels=0&rate=0&land=rogland`);
await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 300_000 });
const run = async (name: string, kind: 'still' | 'anew', views: number[][] | undefined, scene?: string) => {
  if (scene) await page.evaluate((q) => { holdFrames(false); return (window as unknown as App).stellune.show(q); }, scene);
  const said = await page.evaluate(async ({ kind, views }) => {
    holdFrames(true);
    const { renderer: r, sky, state } = (window as unknown as App).stellune, DEG = Math.PI / 180;
    r.enableTimer();
    r.timer!.samples.clear();
    const { geometry } = r.points as unknown as { geometry: { sky: number } };
    const list = views?.map(([fov, elevation, azimuth]) => ({ fov: fov! * DEG, elevation: elevation! * DEG, azimuth: azimuth! * DEG })) ?? Array.from({ length: 6 }, () => ({ ...state.view }));
    const started = performance.now();
    let n = 0;
    for (const view of list) {
      for (let i = 0; i < (kind === 'anew' ? 3 : 1); i++) {
        if (kind === 'anew') {
          r.readapt();
          geometry.sky = -1;
          if (!i) r.invalidateSky();
        }
        r.render(sky, view, state.options, 0, 10 + n, 1);
        await r.device.queue.onSubmittedWorkDone();
        await r.timer!.drain();
        n++;
      }
    }
    const wall = (performance.now() - started) / n;
    const total = [...r.timer!.samples].map(([label, v]) => [label, v.reduce((a, b) => a + b, 0) / n, v.length] as const).sort((a, b) => b[1] - a[1]);
    return `${wall.toFixed(0)} ms a frame of ${n}: ` + total.slice(0, 14).map(([l, ms, k]) => `${l} ${ms.toFixed(0)} (${k})`).join(', ');
  }, { kind, views });
  console.log(`${name}: ${said}`);
};
await run('hidden 60° level', 'anew', [[60, 0, 0], [60, 0, 95], [60, -35, 0]]);
await run('hidden 120° up', 'anew', [[120, 10, 0], [120, 10, 250]]);
await run('hidden 180° down', 'anew', [[180, -40, 0], [180, -40, 95]]);
await run('hidden 100° nadir', 'anew', [[100, -90, 0]]);
await run('hidden 15°', 'anew', [[15, 4, 0], [15, 4, 95]]);
await run('hidden 3°', 'anew', [[3, 1, 0], [3, 1, 95]]);
for (const name of ['noon', 'moonless', 'evening', 'fullmoon', 'zenith', 'jupiter', 'moonzoom', 'crescent'])
  await run(name, 'still', undefined, `${SCENES[name]}&rate=0&labels=0&eye=0`);
await browser.close();
await server.close();
