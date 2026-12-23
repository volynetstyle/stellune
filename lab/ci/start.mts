// Where the time of a page's start goes: every submission with its label and the time until the GPU has done it, every
// pipeline, and the moments of the page. Three loads in a row in one browser.
//   STELLUNE_GPU=… node --experimental-strip-types lab/ci/start.mts [query…]
import { launchChrome, root, startServer } from '../../checks/browser.mts';
import { SCENES } from '../../checks/scenes.mts';
void root;
const { server, url } = await startServer(5181);
const browser = await launchChrome();
const loads = ['noon', 'noon', 'moonless'] as const;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => {
    const log: [string, number, number][] = ((window as any).spans = []);
    const t0 = performance.timeOrigin, now = () => performance.timeOrigin + performance.now() - t0;
    const names = new WeakMap<object, string>();
    const E = GPUDevice.prototype.createCommandEncoder;
    GPUDevice.prototype.createCommandEncoder = function (d) {
      const e = E.call(this, d);
      names.set(e, d?.label || 'encoder');
      return e;
    };
    const F = GPUCommandEncoder.prototype.finish;
    GPUCommandEncoder.prototype.finish = function (d) {
      const b = F.call(this, d);
      names.set(b, names.get(this) ?? '?');
      return b;
    };
    const S = GPUQueue.prototype.submit;
    let last = 0;
    GPUQueue.prototype.submit = function (list) {
      const name = [...list].map((b) => names.get(b) ?? '?').join('+'), at = now();
      S.call(this, list);
      void this.onSubmittedWorkDone().then(() => {
        const done = now();
        log.push(['gpu ' + name, Math.max(at, last), done]);
        last = done;
      });
    };
    for (const kind of ['createComputePipelineAsync', 'createRenderPipelineAsync'] as const) {
      const P = GPUDevice.prototype[kind] as any;
      (GPUDevice.prototype as any)[kind] = async function (d: any) {
        const at = now(), p = await P.call(this, d);
        log.push(['pipeline ' + d.label, at, now()]);
        return p;
      };
    }
    const R = window.fetch;
    window.fetch = async (...a) => {
      const at = now(), r = await R(...a);
      log.push(['fetch ' + String((a[0] as Request).url ?? a[0]).replace(/.*\/data\//, ''), at, now()]);
      return r;
    };
  });
  for (const name of loads) {
    const at = Date.now();
    await page.goto(`${url}?${SCENES[name]}&rate=0&labels=0`);
    const loaded = Date.now() - at;
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 300_000 });
    const spans = await page.evaluate(async () => {
      const spans = (window as any).spans as [string, number, number][];
      return { spans, resources: performance.getEntriesByType('resource').length, scripts: performance.getEntriesByType('resource').filter((r: any) => r.initiatorType === 'script' || r.name.includes('/src/')).reduce((m, r: any) => Math.max(m, r.responseEnd), 0) };
    });
    console.log(`== ${name}: page ${loaded} ms, ready ${Date.now() - at} ms, ${spans.resources} files, last script ${spans.scripts.toFixed(0)}`);
    const sum = new Map<string, [number, number, number, number]>();
    for (const [what, a, b] of spans.spans) {
      const s = sum.get(what) ?? [0, 0, a, b];
      sum.set(what, [s[0] + 1, s[1] + b - a, Math.min(s[2], a), Math.max(s[3], b)]);
    }
    for (const [what, [n, ms, a, b]] of [...sum].sort((x, y) => x[1][2] - y[1][2]))
      if (ms > 150) console.log(`${(a / 1000).toFixed(1).padStart(7)} –${(b / 1000).toFixed(1).padStart(6)}  ${(ms / 1000).toFixed(2).padStart(7)} s  ×${n}  ${what}`);
  }
} finally {
  await browser.close();
  await server.close();
}
