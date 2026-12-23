// How fast the app runs on each WebGPU that CI can offer: its start, the tables of a place, frames of each scene.
//   STELLUNE_GPU=swiftshader|lavapipe|metal|warp node --experimental-strip-types lab/ci/probe.mts
import { mkdirSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { benign, launchChrome, root, startServer } from '../../checks/browser.mts';
import { SCENES } from '../../checks/scenes.mts';

const out = `${root}checks/out`;
mkdirSync(out, { recursive: true });
const report: Record<string, unknown> = { gpu: process.env.STELLUNE_GPU, cpu: cpus()[0]?.model, cores: cpus().length };
const log = (what: string, value: unknown) => {
  report[what] = value;
  console.log(what, JSON.stringify(value));
};
console.log(JSON.stringify(report));
let at = Date.now();
const took = () => {
  const s = (Date.now() - at) / 1000;
  at = Date.now();
  return Number(s.toFixed(2));
};
const { server, url } = await startServer(5181);
const browser = await launchChrome();
log('browser', [browser.version(), took()]);
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !benign(m.text())) console.log(m.type(), m.text().slice(0, 600));
  });
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(`${url}?${SCENES.noon}&rate=0&labels=0`);
  log(
    'adapter',
    await page.evaluate(async () => {
      const seen = async (o?: GPURequestAdapterOptions) => {
        const a = await navigator.gpu?.requestAdapter(o);
        const i = a?.info;
        return a && i && {
          vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description,
          fallback: (i as { isFallbackAdapter?: boolean }).isFallbackAdapter,
          features: [...a.features].filter((f) => /timestamp|compression|filterable|f16/.test(f)).join(' '),
        };
      };
      return { usual: await seen({ powerPreference: 'high-performance' }), forced: await seen({ forceFallbackAdapter: true }) };
    }),
  );
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 300_000 });
  log('error', await page.evaluate(() => document.body.dataset.error ?? null));
  log('ready, s', took());
  type Scope = { stellune: { renderer: any; sky: any; state: any; show(q: string): Promise<void> } };
  log(
    'tables of a place, s',
    await page.evaluate(async () => {
      const { renderer: r, state } = (window as unknown as Scope).stellune, own = r.render, s: number[] = [];
      r.render = () => {};
      await r.device.queue.onSubmittedWorkDone();
      for (let i = 0; i < 2; i++) {
        const t = performance.now();
        r.setPlace(state.place);
        await r.device.queue.onSubmittedWorkDone();
        s.push((performance.now() - t) / 1000);
      }
      r.render = own;
      return s;
    }),
  );
  took();
  for (const [name, q] of Object.entries(SCENES)) {
    await page.evaluate((q) => (window as unknown as Scope).stellune.show(q), `${q}&rate=0&labels=0`);
    const shown = took();
    const times = await page.evaluate(async () => {
      const { renderer: r, state, sky } = (window as unknown as Scope).stellune, own = r.render;
      r.render = () => {};
      await r.device.queue.onSubmittedWorkDone();
      const time = async (n: number, f: (i: number) => void) => {
        const t = performance.now();
        for (let i = 0; i < n; i++) f(i);
        await r.device.queue.onSubmittedWorkDone();
        return (performance.now() - t) / n;
      };
      const relit = await time(3, () => { r.invalidateSky(); own.call(r, { ...sky }, state.view, state.options, 0, 10, 1); });
      const turning = await time(4, (i) => own.call(r, sky, { ...state.view, azimuth: state.view.azimuth + 0.002 * (i + 1) }, state.options, 0, 10, 1));
      const still = await time(6, () => own.call(r, sky, state.view, state.options, 0, 10, 1));
      r.readapt();
      own.call(r, sky, state.view, state.options, 0, 10, 1);
      const w = r.view.width, h = r.view.height, sum = async (target: string) => {
        const { data } = await r.readScene(0, 0, w, h, target), v = [0, 0, 0, 0];
        for (let i = 0; i < data.length; i++) v[i & 3]! += data[i]!;
        return v.map((x) => x / (w * h));
      };
      const state0 = [...(await r.readAdaptation())].slice(0, 4);
      const read = { scene: await sum('scene'), points: await sum('points'), state: state0 };
      r.render = own;
      return { relit, turning, still, read };
    });
    log(name, { shown, 'relit, ms': Math.round(times.relit), 'turning, ms': Math.round(times.turning), 'still, ms': Math.round(times.still), ...times.read });
    await page.screenshot({ path: `${out}/${name}.png` });
    took();
  }
} finally {
  writeFileSync(`${out}/probe-${process.env.STELLUNE_GPU}-${process.platform}-${process.arch}.json`, JSON.stringify(report, null, 1));
  await browser.close();
  await server.close();
}
