// Compare compatible points modules in fresh pages without changing the working tree.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { transformWithEsbuild } from 'vite';
import { launchChrome, root, startServer } from './browser.mts';

const revision = '5d8437a';
const old = (file: string) => execFileSync('git', ['show', revision + ':src/render/' + file], { encoding: 'utf8' });
const smoke = process.argv.includes('--smoke');
const modules = ['points.ts', 'shaders/points.wgsl'];
const candidate = modules.map(file => readFileSync(root + 'src/render/' + file, 'utf8').replaceAll('\r\n', '\n'));
assert.ok(smoke || modules.some((file, i) => old(file) !== candidate[i]), 'B equals control. Apply the M2 candidate in an isolated checkout first.');
const digest = createHash('sha256').update(candidate.join('\0')).digest('hex');
const ts = (await transformWithEsbuild(old('points.ts'), 'points.ts', { target: 'esnext',
  define: { 'import.meta.env.DEV': 'true' } })).code;
const wgsl = 'export default ' + JSON.stringify(old('shaders/points.wgsl'));
const query = '?t=2026-01-14T23:00:00Z&lat=-17&lon=0&look=Jupiter&fov=0.025&rate=0&terrain=0&labels=0&eye=0&seeing=0&presentation=native';
const { server, url } = await startServer(5205);
const browser = await launchChrome();
const runs = [];
try {
  for (let i = 0; i < (smoke ? 1 : 3); i++) {
    const samples = [];
    for (const stage of ['A', 'B', 'A2']) {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      let loaded = 0;
      if (stage !== 'B') {
        for (const [pattern, body] of [['**/render/points.ts*', ts], ['**/shaders/points.wgsl?*', wgsl]] as const)
          await page.route(pattern, route => { loaded++; return route.fulfill({ contentType: 'application/javascript', body }); });
      }
      await page.goto(url + query);
      await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 120000 });
      assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
      if (stage !== 'B') assert.equal(loaded, 2);
      const times = await page.evaluate(async smoke => {
        const r = (window as unknown as { stellune: { renderer: import('../src/render/frame.ts').RenderState & import('../src/render/inspect.ts').Inspected } }).stellune.renderer;
        const frame = () => new Promise(requestAnimationFrame);
        for (let n = 0; n < (smoke ? 3 : 60); n++) await frame();
        if (!r.enableTimer() || r.view.width !== 1920 || r.view.height !== 1080) throw Error('Native timestamps required');
        const timer = r.timer!, rows = [];
        for (let n = 0; n < (smoke ? 5 : 180); n++) {
          rows.push(timer.beginFrame(n));
          await frame();
        }
        r.timer = undefined;
        await timer.drain();
        return rows;
      }, smoke);
      await page.close();
      assert.ok(times.every(t => t.status === 'complete'));
      const sorted = times.map(t => t.ms!).sort((a, b) => a - b);
      const median = (sorted[Math.floor(sorted.length / 2)]! + sorted[Math.floor((sorted.length - 1) / 2)]!) / 2;
      const p99 = sorted[Math.ceil(.99 * sorted.length) - 1]!;
      console.log(i, stage, median);
      samples.push({ stage, median, p99, times });
    }
    const [a,b,c] = samples.map(s => s.median) as [number,number,number];
    const drift = Math.abs(c - a) / a;
    runs.push({ samples, drift, accepted: drift <= .05, change: 2 * b / (a + c) - 1 });
    if (smoke) continue;
    mkdirSync(root + 'checks/out', { recursive: true });
    writeFileSync(root + 'checks/out/m2-aba.json', JSON.stringify({ revision, digest, query, browser: browser.version(), runs }));
  }
  if (smoke) console.log("Smoke only. No timing conclusions.");
  else console.table(runs.map(({ drift, accepted, change }) => ({ drift, accepted, change })));
  assert.ok(smoke || runs.every(r => r.accepted), 'Inconclusive: control drift exceeds 5%');
} finally {
  await browser.close();
  await server.close();
}
