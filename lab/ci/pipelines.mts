// What the programs of a page cost to compile, one at a time, and all at once as the app asks for them.
import { launchChrome, startServer } from '../../checks/browser.mts';
const { server, url } = await startServer(5300);
const browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => {
    const w = window as any;
    w.asked = [];
    for (const kind of ['createComputePipelineAsync', 'createRenderPipelineAsync', 'createComputePipeline', 'createRenderPipeline'] as const) {
      const own = GPUDevice.prototype[kind] as any;
      (GPUDevice.prototype as any)[kind] = function (d: any) {
        const at = performance.now(), row: any = { kind, d, device: this, at, own };
        w.asked.push(row);
        const p = own.call(this, d);
        if (p.then) p.then(() => (row.done = performance.now()));
        else row.done = performance.now();
        return p;
      };
    }
  });
  await page.goto(url + '?t=2026-08-12T21:30:00Z&rate=0&labels=0');
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 300_000 });
  const rows = await page.evaluate(async () => {
    const w = window as any, all = w.asked.splice(0), out = [];
    w.stellune.renderer.render = () => {};
    await new Promise((r) => setTimeout(r, 1500));
    for (const { kind, d, device, at, done, own } of all) {
      const name = d.label || d.compute?.entryPoint || `${d.vertex?.entryPoint}/${d.fragment?.entryPoint}`;
      const t = performance.now();
      await own.call(device, d);
      out.push({ kind, name, layout: typeof d.layout === 'string' ? d.layout : 'own', asked: Math.round(at), took: Math.round(done - at), alone: Math.round(performance.now() - t) });
    }
    return out;
  });
  console.log('sum alone', rows.reduce((s, r) => s + r.alone, 0), 'ms of', rows.length);
  for (const r of rows.sort((a, b) => b.alone - a.alone)) if (r.alone > 20) console.log(JSON.stringify(r));
} finally {
  await browser.close();
  await server.close();
}
