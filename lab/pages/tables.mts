// What each part of the tables of a place costs the GPU, beside a quarter of a slice and a whole frame.
import { launchChrome, openSky, startServer } from '../../checks/browser.mts';
import type { RenderState } from '../../src/render/frame.ts';
import type { Inspected } from '../../src/render/inspect.ts';
import type { Place } from '../../src/render/state.ts';

type App = { stellune: { renderer: RenderState & Inspected; sky: never; state: { place: Place; view: never; options: never } } };
const { server, url } = await startServer(5262),
  browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  await openSky(page, `${url}?t=2026-06-21T12:00:00Z&rate=0&lat=45&lon=0&h=0&az=270&el=20&fov=70&labels=0`);
  const out = await page.evaluate(async () => {
    holdFrames(true);
    const { renderer: r, state, sky } = (window as unknown as App).stellune;
    await r.device.queue.onSubmittedWorkDone();
    r.enableTimer();
    const timer = r.timer!, begun = performance.now();
    const cpu: string[] = [];
    const submit = r.device.queue.submit.bind(r.device.queue);
    let last = performance.now();
    r.device.queue.submit = (c) => {
      const now = performance.now();
      cpu.push((now - last).toFixed(1));
      last = now;
      return submit(c);
    };
    const air = await r.preparePlace(state.place);
    r.device.queue.submit = submit;
    const whole = performance.now() - begun;
    await timer.drain();
    const tables = Object.fromEntries([...timer.samples].map(([k, v]) => [k, v.map((x) => +x.toFixed(1))]));
    timer.samples.clear();
    const start = performance.now();
    air.commit();
    const commit = performance.now() - start;
    const frames: Record<string, number>[] = [];
    for (let i = 0; i < 4; i++) {
      timer.samples.clear();
      r.invalidateSky();
      r.render(sky, state.view, state.options, 0, 10 + i / 60);
      await r.device.queue.onSubmittedWorkDone();
      await timer.drain();
      frames.push(Object.fromEntries([...timer.samples].map(([k, v]) => [k, +v.reduce((a, b) => a + b, 0).toFixed(1)])));
    }
    return { whole, tables, cpu, commit, frames };
  });
  console.log(JSON.stringify(out, null, 1));
} finally {
  await browser.close();
  await server.close();
}
