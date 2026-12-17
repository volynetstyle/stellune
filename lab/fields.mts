import { mkdirSync, writeFileSync } from 'node:fs';
import { launchChrome, root, startServer } from '../checks/browser.mts';
const N = 480, out = `${root}checks/out`; mkdirSync(out, { recursive: true });
const CASES: [string, string][] = [
  ...[14, 5, 2, 0.5, 0.05].map(f => [`sirius-${f}`, `t=2026-01-14T23:30:00Z&look=Sirius&fov=${f}`] as [string, string]),
  ...[5, 2].map(f => [`pleiades-${f}`, `t=2026-11-25T22:30:00Z&look=Alcyone&fov=${f}`] as [string, string]),
  ...[5, 1].map(f => [`m42-${f}`, `t=2026-01-14T22:30:00Z&look=M42&fov=${f}`] as [string, string]),
  ...[14, 3].map(f => [`dark-${f}`, `t=2026-01-14T23:30:00Z&az=0&el=60&fov=${f}`] as [string, string]),
  ...[10, 3, 1].map(f => [`jupiter-${f}`, `t=2026-01-14T23:30:00Z&look=jupiter&fov=${f}`] as [string, string]),
  ...[10, 3].map(f => [`venus-${f}`, `t=2026-12-17T05:20:00Z&look=venus&fov=${f}`] as [string, string]),
  ['saturn-0.02', 't=2026-10-04T23:30:00Z&look=saturn&fov=0.02'], ['mars-0.01', 't=2026-12-17T04:00:00Z&look=mars&fov=0.01'],
  ['moon-2', 't=2026-08-28T22:00:00Z&look=moon&fov=2'], ['day-5', 't=2026-12-17T10:00:00Z&az=0&el=45&fov=5'],
];
const { server, url } = await startServer(5232); const browser = await launchChrome();
const page = await browser.newPage({ viewport: { width: N, height: N }, deviceScaleFactor: 1 });
await page.goto(`${url}?t=2026-01-14T23:30:00Z&lat=0&lon=0&terrain=0&land=field&labels=0&rate=0&look=Sirius&fov=5`);
await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 300_000 });
await page.addStyleTag({ content: 'body *:not(#sky):not(:has(#sky)) { visibility: hidden !important }' });
for (const [name, q] of CASES) {
  const r = await page.evaluate(async ({ q, N }) => {
    const s = (window as any).stellune; await s.show(q + '&terrain=0&labels=0&rate=0');
    for (let i = 0; i < 12; i++) s.renderer.render(s.sky, s.state.view, s.state.options, 1, 100, 1);
    const [p, c, a] = await Promise.all([s.renderer.readScene(0, 0, N, N, 'points'), s.renderer.readScene(0, 0, N, N, 'scene'), s.renderer.readAdaptation()]);
    const y: number[] = [], v: number[] = [];
    for (let i = 0; i < N * N; i++) { y.push(p.data[4 * i + 1] / a[0] + c.data[4 * i + 1] / a[13]); v.push(p.data[4 * i + 3] / a[0] + c.data[4 * i + 3] / a[13]); }
    return { y, v, a: [...a], azel: [s.state.view.azimuth, s.state.view.elevation] };
  }, { q, N });
  writeFileSync(`${out}/field-${name}.f32`, Float32Array.from(r.y)); writeFileSync(`${out}/field-${name}.v32`, Float32Array.from(r.v));
  await page.screenshot({ path: `${out}/field-${name}.png` });
  const mean = r.y.reduce((s, v) => s + v, 0) / r.y.length, sorted = [...r.y].sort((a, b) => a - b);
  console.log(`FIELD ${name} mean ${mean.toPrecision(3)} median ${sorted[sorted.length >> 1]!.toPrecision(3)} max ${sorted.at(-1)!.toPrecision(3)} exposure ${r.a[0].toPrecision(3)} adapted ${r.a[1].toPrecision(3)} ${r.a[2].toPrecision(3)} el ${(r.azel[1] * 57.3).toFixed(0)}`);
}
await browser.close(); await server.close();
