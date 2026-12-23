// Where the seconds of a page load go on the software GPU: the page's own timeline, and Chrome's trace of the GPU process.
import { launchChrome, startServer } from './browser.mts';
import { dropFrames } from './measure.mts';
import { SCENES } from './scenes.mts';

const { server, url } = await startServer(5251);
const VARIANTS: [string, string, boolean, boolean][] = [
  // name, scene, frames dropped until ready, traced
  ['warm up', SCENES.noon!, false, false],
  ['noon', SCENES.noon!, false, true],
  ['noon, dropped', SCENES.noon!, true, true],
  ['moonless', SCENES.moonless!, false, false],
  ['moonless, dropped', SCENES.moonless!, true, false],
  ['moonless, dropped, no terrain', SCENES.moonless! + '&terrain=0', true, false],
];
for (const [name, scene, drop, traced] of VARIANTS) {
  const began = performance.now();
  const browser = await launchChrome();
  const page = await browser.newPage({ viewport: { width: 640, height: 360 }, deviceScaleFactor: 1 });
  const opened = performance.now();
  if (drop) {
    await page.addInitScript(dropFrames);
    await page.addInitScript(() => Object.assign(window, { drop: true }));
  }
  await page.addInitScript(() => {
    const at = () => Math.round(performance.now());
    const said: [number, string][] = [];
    Object.assign(window, { said });
    const { requestDevice } = GPUAdapter.prototype,
      { submit } = GPUQueue.prototype,
      { finish } = GPUCommandEncoder.prototype,
      labels = new WeakMap<GPUCommandBuffer, string>();
    said.push([at(), 'script']);
    GPUAdapter.prototype.requestDevice = async function (d) {
      const device = await requestDevice.call(this, d);
      said.push([at(), 'device']);
      return device;
    };
    let first = 0, open = 0;
    for (const key of ['createComputePipelineAsync', 'createRenderPipelineAsync'] as const) {
      const own = GPUDevice.prototype[key] as (d: unknown) => Promise<unknown>;
      (GPUDevice.prototype as unknown as Record<string, unknown>)[key] = async function (this: GPUDevice, d: { label?: string }) {
        if (!open++) said.push([(first = at()), 'pipelines asked']);
        const p = await own.call(this, d);
        if (!--open) said.push([at(), `pipelines there, after ${at() - first}`]);
        return p;
      };
    }
    GPUCommandEncoder.prototype.finish = function (d) {
      const c = finish.call(this, d);
      labels.set(c, this.label || 'without a name');
      return c;
    };
    GPUQueue.prototype.submit = function (list) {
      const name = [...list].map((c) => labels.get(c)).join(), t = at();
      const r = submit.call(this, list);
      void this.onSubmittedWorkDone().then(() => said.push([t, `${name}: done after ${at() - t}`]));
      return r;
    };
    const look = setInterval(() => {
      if (document.body?.dataset.ready) {
        said.push([at(), 'ready']);
        clearInterval(look);
      }
    }, 20);
  });
  if (traced) await browser.startTracing(page, { categories: ['gpu.dawn', 'disabled-by-default-gpu.dawn', 'disabled-by-default-gpu.graphite.dawn', 'gpu', 'toplevel'] });
  await page.goto(`${url}?${scene}&rate=0&labels=0`);
  await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 300_000 });
  const ready = performance.now();
  const trace = traced ? await browser.stopTracing() : undefined;
  await page.waitForTimeout(500);
  const said = await page.evaluate(() => (window as unknown as { said: [number, string][] }).said.sort((a, b) => a[0] - b[0]));
  console.log(`== ${name}: browser ${Math.round(opened - began)} ms, page ${Math.round(ready - opened)} ms`);
  // Runs of the same thing in one line.
  let last = '', n = 0;
  for (const [t, what] of said) {
    const kind = what.replace(/\d+$/, '');
    if (kind === last && ++n > 12) continue;
    if (kind !== last) n = 0;
    last = kind;
    console.log(`   ${String(t).padStart(6)}  ${what}`);
  }
  if (trace) {
    const { traceEvents } = JSON.parse(trace.toString()) as { traceEvents: { name: string; cat: string; ph: string; ts: number; dur?: number; tid: number; pid: number; args?: { name?: string } }[] };
    const threads = new Map<string, string>();
    for (const e of traceEvents) if (e.name === 'thread_name') threads.set(`${e.pid}/${e.tid}`, e.args!.name!);
    const by = new Map<string, { ms: number; n: number }>(), open = new Map<string, { name: string; ts: number }[]>();
    const add = (e: { name: string; pid: number; tid: number }, us: number) => {
      const key = `${threads.get(`${e.pid}/${e.tid}`) ?? e.tid} | ${e.name}`, o = by.get(key) ?? { ms: 0, n: 0 };
      o.ms += us / 1000;
      o.n++;
      by.set(key, o);
    };
    for (const e of traceEvents) {
      const of = `${e.pid}/${e.tid}`;
      if (e.ph === 'X') add(e, e.dur ?? 0);
      else if (e.ph === 'B') open.set(of, [...(open.get(of) ?? []), { name: e.name, ts: e.ts }]);
      else if (e.ph === 'E') {
        const b = open.get(of)?.pop();
        if (b) add({ ...e, name: b.name }, e.ts - b.ts);
      }
    }
    for (const [key, { ms, n }] of [...by].sort((a, b) => b[1].ms - a[1].ms).slice(0, 45)) console.log(`      ${ms.toFixed(0).padStart(7)} ms ×${String(n).padEnd(6)} ${key}`);
  }
  await browser.close();
}
await server.close();
