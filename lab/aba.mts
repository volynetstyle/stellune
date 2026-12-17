// Scene pass GPU time of shader variants, interleaved. node --experimental-transform-types .tmp/lab.mts <variants.mts> [--size WxH@D] [--scene re] [--rounds n] [--only re] [--error]
import { createServer } from 'vite';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchChrome, root } from '../checks/browser.mts';
const arg = (n: string, d: string) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]!; };
export type Variant = { root?: string; edits?: Record<string, [string | RegExp, string][]> };
const { variants: all } = await import(pathToFileURL(resolve(process.argv[2]!)).href) as { variants: Record<string, Variant> };
const variants = Object.entries(all).filter(([n], i) => i === 0 || new RegExp(arg('only', '.')).test(n));
const [w, h, dpr] = arg('size', '780x1688@3').split(/[x@]/).map(Number) as [number, number, number];
const rounds = Number(arg('rounds', '3')), error = process.argv.includes('--error');
const N = 't=2026-08-12T21:30:00Z&';
const SCENES: Record<string, string> = Object.fromEntries(Object.entries({
  'night-wide': N + 'az=180&el=50&fov=120',
  'night': N + 'az=270&el=50&fov=100',
  'night-barnard': N + 'az=202&el=45&fov=100',
  'night-10': N + 'az=180&el=50&fov=10',
  'm42': 't=2026-12-12T00:00:00Z&look=m42&fov=5',
  'day': 't=2026-06-21T09:30:00Z&az=180&el=10&fov=70',
  'day-sky': 't=2026-06-21T09:30:00Z&az=0&el=50&fov=70&terrain=0',
  'twilight': 't=2026-06-21T19:05:00Z&az=320&el=8&fov=90',
  'fullmoon': 't=2026-08-28T21:00:00Z&az=150&el=15&fov=70',
  'crescent': 't=2026-12-12T14:50:00Z&look=moon&fov=3',
  'sun': 't=2026-06-21T05:30:00Z&look=sun&fov=40',
  'horizon': N + 'az=180&el=1&fov=8&terrain=0',
  'b68': 't=2026-06-14T00:00:00Z&lat=-24&lon=0&look=B%2068&fov=2&terrain=0',
  'nebula': 't=2026-08-12T22:00:00Z&lat=45&lon=0&look=NGC%207000&fov=8&terrain=0',
  'zenith': N + 'az=0&el=89&fov=150&terrain=0',
}).filter(([n]) => new RegExp('^(' + arg('scene', 'night-wide|day') + ')$').test(n)));
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
const browser = await launchChrome();
const urls = new Map<string, string>(), servers = [];
for (const [, v] of variants) {
  const path = resolve(v.root ?? root);
  if (urls.has(path)) continue;
  const s = await createServer({ root: path, configFile: path + '/vite.config.ts', logLevel: 'error', cacheDir: path + '/.tmp/vite-lab-' + urls.size, server: { port: 5420 + urls.size, strictPort: false, watch: null } });
  await s.listen(); servers.push(s); urls.set(path, s.resolvedUrls!.local[0]! + 'sky/');
}
const run = async (v: Variant, query: string) => {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  page.on('console', (m) => { if (m.type() === 'error') console.log(m.text().slice(0, 1500)); });
  for (const [file, edits] of Object.entries(v.edits ?? {})) await page.route('**/' + file + '*', async (r) => {
    const res = await r.fetch(); let t = await res.text();
    const m = t.match(/export default (".*")/s);
    let s = m ? JSON.parse(m[1]!) as string : t;
    s = s.replace(/\r\n/g, '\n');
    for (const [a, b] of edits) { const n = s.replace(a, () => b); if (n === s) throw Error('edit missed: ' + a); s = n; }
    await r.fulfill({ response: res, body: m ? 'export default ' + JSON.stringify(s) : s });
  });
  await page.goto(`${urls.get(resolve(v.root ?? root))}?${query}&rate=0&labels=0&land=rogland&presentation=native`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
  const e = await page.evaluate(() => document.body.dataset.error); if (e) throw Error(e);
  await page.waitForTimeout(700);
  const out = await page.evaluate(async (error) => {
    const { renderer: r, sky, state } = (window as any).stellune;
    const render = r.render.bind(r), tick = () => new Promise(requestAnimationFrame);
    r.render = () => {};
    if (!r.enableTimer()) throw Error('no timer');
    const rows: any[] = []; let n = 0;
    const go = async (count: number, keep: boolean) => {
      for (let k = 0; k < count; k++, n++) { const row = r.timer.beginFrame(n);
        render(sky, { ...state.view, azimuth: state.view.azimuth + 1e-9 * (n % 2) * (1 + state.view.fov * 1e6) }, state.options, 0, 10, 1); if (keep) rows.push(row); }
      await r.device.queue.onSubmittedWorkDone(); await r.timer.drain(); await tick();
    };
    for (let k = 0; k < 3; k++) await go(3, false);
    for (let k = 0; k < 6; k++) await go(3, true);
    const sum = (f: any, l: string) => f.labels.reduce((s: number, x: string, i: number) => s + (x === l ? f.passes[i] : 0), 0);
    const ok = rows.filter((f) => f.status === 'complete');
    const passes = { scene: ok.map((f) => sum(f, 'scene')), points: ok.map((f) => sum(f, 'points')), display: ok.map((f) => sum(f, 'display')) };
    let image = '', image2 = '', exposure = 0;
    if (error) {
      r.timer = undefined;
      render(sky, { ...state.view }, state.options, 0, 10, 1); await tick();
      render(sky, { ...state.view, fov: state.view.fov * (1 + 1e-12) }, state.options, 0, 10, 1);
      const t = r.targets, a = await r.readAdaptation(); exposure = a[13];
      const enc = async (target: string) => { const d = (await r.readScene(0, 0, t.width, t.height, target)).data as Float32Array; const b = new Uint8Array(d.buffer, d.byteOffset, d.byteLength); let s = ''; for (let i = 0; i < b.length; i += 49152) s += btoa(String.fromCharCode(...b.subarray(i, i + 49152))); return s; };
      image = await enc('scene'); image2 = await enc('mask');
    }
    const b = r.scene.bounds && r.scene.rectangles !== undefined ? Array.from(r.scene.bounds.slice(0, 4 * r.scene.rectangles)).join(' ') : '';
    return { rect: b, passes, image, image2, exposure, share: r.scene.detailPixels === undefined ? (r.scene.detail === undefined ? NaN : +r.scene.detail) : r.scene.detailPixels / r.targets.width / r.targets.height, w: r.targets.width, h: r.targets.height };
  }, error);
  await page.close();
  return out;
};
const decode = (s: string, k: number) => { const b = Buffer.from(s, 'base64'); const f = new Float32Array(b.buffer, b.byteOffset, b.length / 4); return k === 1 ? f : Float32Array.from(f, (x) => x * k); };
try {
  for (const [scene, query] of Object.entries(SCENES)) {
    const times = variants.map(() => ({ scene: [] as number[], points: [] as number[], display: [] as number[] }));
    let ref: Float32Array | undefined, refMask: Float32Array | undefined;
    for (let round = 0; round < rounds; round++) for (let j = 0; j < variants.length; j++) {
      const i = round % 2 ? variants.length - 1 - j : j;
      const r = await run(variants[i]![1], query);
      for (const k of ['scene', 'points', 'display'] as const) times[i]![k].push(median(r.passes[k]));
      if (!round) console.log(scene, variants[i]![0], r.w + 'x' + r.h, 'detail', r.share.toFixed(3), 'scene', median(r.passes.scene).toFixed(2), i ? '' : 'rectangles ' + r.rect);
      if (error && round === 0) {
        const d = decode(r.image, 1 / r.exposure), m = decode(r.image2, 1);
        if (i === 0) { ref = d; refMask = m; console.log(`${scene} ${r.w}x${r.h} exposure ${r.exposure}`); } else {
          const rel: number[][] = [[], [], [], []], signed = [0, 0, 0, 0]; let at = 0, worst = 0, mask = 0;
          for (let p = 0; p < d.length; p++) { const c = p & 3, a = ref![p]!, e = a === 0 && d[p] === 0 ? 0 : (d[p]! - a) / Math.max(Math.abs(a), 1e-12); rel[c]!.push(Math.abs(e)); signed[c] += e; if (Math.abs(e) > worst) { worst = Math.abs(e); at = p >> 2; } }
          for (let p = 0; p < m.length; p++) mask = Math.max(mask, Math.abs(m[p]! - refMask![p]!) / Math.max(1, Math.abs(refMask![p]!)));
          const q = rel.map((v) => { v.sort((a, b) => a - b); return [.5, .99, .9999, 1].map((f) => (100 * v[Math.min(v.length - 1, Math.floor(v.length * f))]!).toFixed(3)).join('/'); });
          console.log(`  ${variants[i]![0]}: |error| % p50/p99/p99.99/max X ${q[0]} Y ${q[1]} Z ${q[2]} V ${q[3]} bias ${signed.map((s) => (400 * s / d.length).toFixed(4)).join(' ')} worst at ${at % r.w},${Math.floor(at / r.w)} mask ${mask.toExponential(1)}`);
        }
      }
    }
    const base = median(times[0]!.scene);
    variants.forEach(([name], i) => { const t = times[i]!; console.log(`${scene.padEnd(11)} ${name.padEnd(22)} scene ${median(t.scene).toFixed(2)} ms (${(median(t.scene) - base).toFixed(2)}) [${t.scene.map((x) => x.toFixed(1)).join(' ')}] points ${median(t.points).toFixed(2)} display ${median(t.display).toFixed(2)}`); });
  }
} catch (e) { console.error(e); process.exitCode = 1; } finally { await browser.close(); for (const s of servers) await s.close(); }
process.exit();
