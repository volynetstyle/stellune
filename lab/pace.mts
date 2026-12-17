// The rhythm of frames while the time runs or is dragged. base and head as dev servers, one page each.
import { createServer } from 'vite'; import { resolve } from 'node:path'; import { launchChrome } from '../checks/browser.mts';
const roots: [string, string][] = [['base', '../base'], ['head', '.']], browser = await launchChrome(), soft = process.env.STELLUNE_GPU === 'swiftshader';
const [W, H, D] = soft ? [240, 420, 1] : [390, 844, 3], S = Number(process.argv[2] ?? 4);
const q = (v: number[], p: number) => v.length ? [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * p))]! : NaN;
try { for (const [name, root] of roots) {
  const path = resolve(root), server = await createServer({ root: path, configFile: path + '/vite.config.ts', logLevel: 'error', cacheDir: path + '/.tmp/vite-pace', server: { port: 5460, strictPort: false, watch: null } });
  await server.listen(); const url = server.resolvedUrls!.local[0]! + 'sky/';
  const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: D, isMobile: true, hasTouch: true }), page = await context.newPage();
  for (const [scene, query] of [['night', 't=2026-08-12T21:30:00Z&lat=45&lon=0&az=200&el=40&fov=70'], ['sunset', 't=2026-08-12T18:40:00Z&lat=45&lon=0&az=290&el=15&fov=70']] as const) {
    await page.goto(`${url}?${query}&rate=0&labels=1&presentation=adaptive&land=rogland`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => { const w = window as any, r = w.stellune.renderer, draw = r.render.bind(r); r.enableTimer(); w.n = 0; w.frames = []; w.rows = [];
      r.render = (...a: any[]) => { const row = r.timer?.beginFrame(w.n++); const s = performance.now(); draw(...a); w.frames.push({ at: s, cpu: performance.now() - s, t: a[0].instant.utcMs }); if (row) w.rows.push(row); }; });
    const measure = async (kind: string, act: () => Promise<void>) => {
      await page.evaluate(() => { const w = window as any; w.frames.length = w.rows.length = 0; }); await act();
      const r = await page.evaluate(async () => { const w = window as any; const f = w.frames.slice(), rows = w.rows.slice(); await w.stellune.renderer.timer?.drain?.(); return { f, gpu: rows.filter((x: any) => x.status === 'complete').map((x: any) => ({ all: x.passes.reduce((a: number, b: number) => a + b, 0), sky: x.labels.reduce((a: number, l: string, i: number) => a + (/sky/.test(l) ? x.passes[i] : 0), 0) })) }; });
      const f = r.f.slice(3), d = f.slice(1).map((x: any, i: number) => x.at - f[i].at), g = r.gpu.slice(3);
      console.log(`${name} ${scene} ${kind}: ${(1000 * d.length / (f.at(-1).at - f[0].at)).toFixed(1)} fps, interval p50/p95/max ${q(d, .5).toFixed(1)}/${q(d, .95).toFixed(1)}/${q(d, 1).toFixed(1)} cpu p50/p95 ${q(f.map((x: any) => x.cpu), .5).toFixed(2)}/${q(f.map((x: any) => x.cpu), .95).toFixed(2)} gpu p50/p95/max ${q(g.map((x: any) => x.all), .5).toFixed(1)}/${q(g.map((x: any) => x.all), .95).toFixed(1)}/${q(g.map((x: any) => x.all), 1).toFixed(1)} sky max ${q(g.map((x: any) => x.sky), 1).toFixed(1)} n ${g.length}`);
    };
    await measure('1 h/s', async () => { await page.evaluate(() => { (window as any).stellune.state.rate = 3600; }); await page.waitForTimeout(S * 1000); await page.evaluate(() => { (window as any).stellune.state.rate = 0; }); });
    await page.waitForTimeout(500);
    const el = page.locator(name === 'base' ? '#day' : '#tape'), box = (await el.boundingBox())!, cdp = await context.newCDPSession(page);
    const y = box.y + box.height / 2, go = (type: string, x?: number) => cdp.send('Input.dispatchTouchEvent', { type: type as any, touchPoints: x === undefined ? [] : [{ x, y, id: 0 }] });
    await measure('drag', async () => { const x0 = box.x + box.width * .8, t0 = performance.now(); const sent: Promise<unknown>[] = [go('touchStart', x0)];
      for (let i = 1; i <= S * 60; i++) { while (performance.now() < t0 + i * 1000 / 60) await new Promise((r) => setTimeout(r, 1)); sent.push(go('touchMove', x0 - box.width * .6 * (.5 - .5 * Math.cos(i / S / 60 * 2 * Math.PI)))); }
      await Promise.all([...sent, go('touchEnd')]); });
  }
  await context.close(); await server.close();
} } catch (e) { console.error(e); process.exitCode = 1; } finally { await browser.close(); process.exit(); }
