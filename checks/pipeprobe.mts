// How long each program takes to compile on the software GPU: one after another, then all at once.
import { launchChrome, startServer } from './browser.mts';
import { SCENES } from './scenes.mts';

const { server, url } = await startServer(5252);
for (const mode of ['warm up', 'one by one', 'at once', 'one by one', 'second page'] as const) {
  const browser = await launchChrome();
  for (let load = 0; load < (mode === 'second page' ? 2 : 1); load++) {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    await page.addInitScript((serial) => {
      const said: [string, number, number][] = [];
      let last: Promise<unknown> = Promise.resolve();
      Object.assign(window, { said });
      for (const key of ['createComputePipelineAsync', 'createRenderPipelineAsync'] as const) {
        const own = GPUDevice.prototype[key] as (d: unknown) => Promise<unknown>;
        (GPUDevice.prototype as unknown as Record<string, unknown>)[key] = function (this: GPUDevice, d: { label?: string }) {
          const run = async () => {
            const t = performance.now(),
              p = await own.call(this, d);
            said.push([`${d.label}`, t, performance.now()]);
            return p;
          };
          return serial ? (last = last.then(run, run)) : run();
        };
      }
    }, mode === 'one by one');
    await page.goto(`${url}?${SCENES.noon!}&rate=0&labels=0`);
    await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 300_000 });
    const said = await page.evaluate(() => (window as unknown as { said: [string, number, number][] }).said);
    console.log(`== ${mode}${load ? ', again' : ''}`);
    if (mode === 'one by one') said.sort((a, b) => b[2] - b[1] - (a[2] - a[1]));
    for (const [label, from, to] of said) console.log(`${String(Math.round(to - from)).padStart(7)} ms  from ${String(Math.round(from)).padStart(6)}  ${label}`);
    console.log(`${String(Math.round(said.reduce((s, [, a, b]) => s + b - a, 0))).padStart(7)} ms in all`);
    await page.close();
  }
  await browser.close();
}
await server.close();
