// Is a page slow for its version or for its place? Three pages at a time as in quant.mts, the middle one of version
// `mid`, the outer ones of the other. With `trace`, a Chrome for each page and what V8 says of its optimizations.
//   node checks/layers/place.mts 1.5.1|1.6.0 plain|trace
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import { build, preview, type Plugin } from 'vite';
import { launchChrome, root } from '../browser.mts';
import { median } from '../compare.ts';
const [, , mid = '1.6.0', how = 'plain'] = process.argv, REPS = how === 'trace' ? 9 : 10, ROUNDS = 8;
const at = { '1.5.1': resolve(root, '../base'), '1.6.0': resolve(root) } as Record<string, string>;
const code = readFileSync(join(root, 'checks/layers/harness.ts.txt'), 'utf8');
const swap: Plugin = { name: 'lab', enforce: 'pre', load: (id) => (/\/src\/app\/main\.ts$/.test(id.split('?')[0]!) ? code : undefined) };
const url: Record<string, string> = {};
for (const [i, v] of Object.keys(at).entries()) {
  const config = { root: at[v]!, configFile: join(at[v]!, 'vite.config.ts'), logLevel: 'error' as const };
  process.chdir(at[v]!);
  await build({ ...config, plugins: [swap], ...(how === 'trace' && { esbuild: { minifyIdentifiers: false, minifySyntax: true, minifyWhitespace: true } }), build: { outDir: 'dist-lab', emptyOutDir: true } });
  await preview({ ...config, build: { outDir: 'dist-lab' }, preview: { port: 5480 + i, strictPort: true, host: '127.0.0.1' } });
  url[v] = `http://127.0.0.1:${5480 + i}/sky/`;
}
process.chdir(root);
mkdirSync('checks/out/trace', { recursive: true });
interface Lab { lab: { names: string[]; time(i: number, ms: number): number } }
const other = mid === '1.5.1' ? '1.6.0' : '1.5.1', places = ['first', 'middle', 'last'] as const;
type Place = (typeof places)[number];
const version = (p: Place) => (p === 'middle' ? mid : other);
const shared = how === 'plain' ? await launchChrome() : undefined;
const path = process.arch === 'arm64' ? chromium.executablePath() : '/usr/bin/google-chrome';
async function traced(file: string) {
  const out = openSync(file, 'w');
  const child = spawn(path, ['--headless=new', '--no-sandbox', '--remote-debugging-port=0', '--user-data-dir=' + mkdtempSync(join(tmpdir(), 'c-')), '--no-first-run',
    '--js-flags=--trace-opt --trace-deopt --trace-osr --trace-turbo-inlining', 'about:blank'], { stdio: ['ignore', out, 'pipe'] });
  const ws = await new Promise<string>((done, fail) => { let text = ''; child.stderr!.on('data', (d) => { text += d; const m = /ws:\/\/\S+/.exec(text); if (m) done(m[0]); }); child.on('exit', () => fail(new Error(text))); });
  const browser = await chromium.connectOverCDP(ws);
  return { browser, close: async () => { await browser.close(); child.kill(); closeSync(out); } };
}
interface Row { rep: number; place: Place; version: string; name: string; each: number[]; from: number; to: number; file: string }
const rows: Row[] = [];
for (let rep = 0; rep < REPS; rep++) {
  const order = rep % 2 ? [...places].reverse() : [...places];
  const open = {} as Record<Place, { page: Page; file: string; close(): Promise<void> }>;
  for (const p of order) {
    const file = `checks/out/trace/${rep}-${p}-${version(p)}.txt`;
    const own = shared ? undefined : await traced(file);
    const browser: Browser = shared ?? own!.browser;
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' }), page = await context.newPage();
    await page.goto(url[version(p)] + '?t=2026-08-12T21:30:00Z&rate=0');
    await page.waitForFunction(() => 'lab' in window);
    open[p] = { page, file, close: async () => { await context.close(); await own?.close(); } };
  }
  const names = await open.first.page.evaluate(() => (window as unknown as Lab).lab.names);
  for (const [i, name] of names.entries()) {
    const size = (p: Place) => (shared ? 0 : statSync(open[p].file).size), from = Object.fromEntries(places.map((p) => [p, size(p)]));
    const time = (p: Place, ms: number) => open[p].page.evaluate(([i, ms]) => (window as unknown as Lab).lab.time(i!, ms!), [i, ms]);
    const each: Record<Place, number[]> = { first: [], middle: [], last: [] };
    for (const p of order) each[p].push(await time(p, 60));
    for (let r = 0; r < ROUNDS; r++) for (const p of r % 2 ? [...order].reverse() : order) each[p].push(await time(p, 12));
    for (const p of places) rows.push({ rep, place: p, version: version(p), name, each: each[p].map((t) => t * 1000), from: from[p]!, to: size(p), file: open[p].file });
  }
  for (const p of order) await open[p].close();
}
await shared?.close();
console.log('machine', cpus()[0]?.model, '| middle', mid, '|', how);
for (const name of [...new Set(rows.map((r) => r.name))].filter((n) => n.startsWith('core'))) {
  const of = rows.filter((r) => r.name === name).map((r) => ({ ...r, ns: median(r.each.slice(1)) }));
  const usual = (v: string) => median(of.filter((r) => r.version === v).map((r) => r.ns));
  for (const p of places) {
    const here = of.filter((r) => r.place === p), v = version(p);
    console.log(`place ${name} | ${p} ${v} | median ${median(here.map((r) => r.ns)).toFixed(2)} | slow ${here.filter((r) => r.ns > 1.35 * usual(v)).length} of ${here.length} | ${here.map((r) => r.ns.toFixed(2)).join(' ')}`);
  }
}
writeFileSync('checks/out/place.json', JSON.stringify({ machine: cpus()[0]?.model, mid, how, rows }));
process.exit(0);
