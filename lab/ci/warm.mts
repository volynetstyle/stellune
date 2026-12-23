// Where the time of a page's start goes once its tables are kept: every submission with its label and the time until the
// GPU has done it, every pipeline, and the moments of the page.
import { launchChrome, startServer } from '../../checks/browser.mts';
import { SCENES } from '../../checks/scenes.mts';
const { server, url } = await startServer(5181);
const browser = await launchChrome();
type Mode = 'as it is' | 'slow frames' | 'one pipeline at a time';
const loads: [string, Mode][] = [
  ['noon', 'as it is'], ['noon', 'as it is'], ['noon', 'slow frames'], ['noon&terrain=0&land=field&milkyway=0', 'as it is'],
  ['noon&terrain=0&land=field&milkyway=0', 'slow frames'], ['noon&terrain=0&land=field&milkyway=0', 'one pipeline at a time'],
];
try {
  for (const [name, mode] of loads) {
    const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
    await page.addInitScript((mode: string) => {
      const log: [string, number, number][] = ((window as any).spans = []);
      const now = () => performance.now();
      if (mode === 'slow frames') {
        const raf = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (cb) => (document.body?.dataset.ready ? raf(cb) : (setTimeout(() => raf(cb), 250) as any));
      }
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
        const what = [...list].map((b) => names.get(b) ?? '?').join('+'), at = now();
        S.call(this, list);
        const called = now();
        if (called - at > 100) log.push(['call of submit ' + what, at, called]);
        void this.onSubmittedWorkDone().then(() => {
          const done = now();
          log.push(['gpu ' + what, Math.max(at, last), done]);
          last = done;
        });
      };
      let before: Promise<unknown> = Promise.resolve();
      for (const kind of ['createComputePipelineAsync', 'createRenderPipelineAsync'] as const) {
        const P = GPUDevice.prototype[kind] as any;
        (GPUDevice.prototype as any)[kind] = async function (d: any) {
          const own = async () => {
            const at = now(), p = await P.call(this, d);
            log.push(['pipeline ' + d.label, at, now()]);
            return p;
          };
          return mode.startsWith('one') ? (before = before.then(own, own)) : own();
        };
      }
      const R = window.fetch;
      window.fetch = async (...a) => {
        const at = now(), r = await R(...a);
        log.push(['fetch ' + String((a[0] as Request).url ?? a[0]).replace(/.*\/data\//, '').replace(/stars\/.*/, 'stars'), at, now()]);
        return r;
      };
    }, mode);
    const at = Date.now();
    await page.goto(`${url}?${name.replace(/^\w+/, (n) => SCENES[n]!)}&rate=0&labels=0`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 300_000 });
    const ready = Date.now() - at;
    const spans = await page.evaluate(async () => {
      const entries = performance.getEntriesByType('resource');
      return { spans: (window as any).spans as [string, number, number][], frames: ((window as any).stellune.renderer as any).frameCount, scripts: entries.filter((r: any) => r.initiatorType === 'script' || r.name.includes('/src/')).reduce((m, r: any) => Math.max(m, r.responseEnd), 0), mark: performance.getEntriesByName('stellune-ready')[0]?.startTime };
    });
    console.log(`WARM == ${mode}: ${name}: ready ${ready} ms (${spans.mark?.toFixed(0)}), last script ${spans.scripts.toFixed(0)}`);
    const sum = new Map<string, [number, number, number, number]>();
    for (const [what, a, b] of spans.spans) {
      const s = sum.get(what) ?? [0, 0, a, b];
      sum.set(what, [s[0] + 1, s[1] + b - a, Math.min(s[2], a), Math.max(s[3], b)]);
    }
    for (const [what, [n, ms, a, b]] of [...sum].sort((x, y) => x[1][2] - y[1][2]))
      if (ms > 120) console.log(`WARM ${(a / 1000).toFixed(1).padStart(7)} –${(b / 1000).toFixed(1).padStart(6)}  ${(ms / 1000).toFixed(2).padStart(7)} s  ×${n}  ${what}`);
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
