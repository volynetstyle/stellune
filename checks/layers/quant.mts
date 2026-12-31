// Quant in the production build of the app, one version against another, in Chrome. Format and verdicts of perf.mts.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import type { CDPSession, Page } from 'playwright-core';
import { build, preview, type Plugin } from 'vite';
import { launchChrome, root } from '../browser.mts';
import { median, type Measured } from '../compare.ts';

const base = resolve(root, '../base'), run = process.argv[2] ?? '1';
const STAGES = { old: base, now: resolve(root), again: base };
type Stage = keyof typeof STAGES;
const stages = Object.keys(STAGES) as Stage[];
const code = readFileSync(join(root, 'checks/layers/harness.ts.txt'), 'utf8');
const swap: Plugin = { name: 'lab', enforce: 'pre', load: (id) => (/\/src\/app\/main\.ts$/.test(id.split('?')[0]!) ? code : undefined) };
const urls = {} as Record<Stage, string>, servers: { close(): Promise<void> }[] = [];
for (const [i, at] of [base, resolve(root)].entries()) {
  const config = { root: at, configFile: join(at, 'vite.config.ts'), logLevel: 'error' as const };
  process.chdir(at);
  await build({ ...config, plugins: [swap], build: { outDir: 'dist-lab', emptyOutDir: true } });
  const assets = join(at, 'dist-lab/assets');
  for (const file of readdirSync(assets).filter((f) => f.endsWith('.js'))) {
    const text = readFileSync(join(assets, file), 'utf8');
    if (text.includes('Cycle detected')) console.log('built', i ? 'now' : 'old', file, text.length, 'edge class:', /.{0,12}=class\{constructor\((\w+,){5}\w+\)/.exec(text)?.[0] ?? 'none', 'const', text.match(/\bconst\b/g)?.length ?? 0);
  }
  const server = await preview({ ...config, build: { outDir: 'dist-lab' }, preview: { port: 5460 + i, strictPort: true, host: '127.0.0.1' } });
  servers.push(server);
  for (const s of stages) if (STAGES[s] === at) urls[s] = `http://127.0.0.1:${5460 + i}/sky/`;
}
process.chdir(root);
interface Lab { lab: { names: string[]; time(i: number, ms: number): number; held: string[]; hold(n: number, kind: number): number; checks(): unknown } }
const browser = await launchChrome();
// What was begun last, and a word when it takes too long.
let doing = '', since = Date.now(), told = false;
const begin = (what: string) => { if (told) console.log('went on after', Date.now() - since, 'ms:', doing); doing = what; since = Date.now(); told = false; };
setInterval(() => { if (!told && Date.now() - since > 15000) { told = true; console.log('STUCK', doing); } }, 1000).unref();
const REPS = 4, ROUNDS = 8, HELD = 20000;
const times = new Map<string, Record<Stage, number[]>>(), bytes = new Map<string, Record<Stage, number[]>>();
const heap = async (cdp: CDPSession) => {
  for (let i = 0; i < 3; i++) await cdp.send('HeapProfiler.collectGarbage');
  return (await cdp.send('Runtime.getHeapUsage')).usedSize;
};
for (let rep = 0; rep < REPS; rep++) {
  const open = {} as Record<Stage, Page>;
  // Another order every time: the first page of a browser is not like the others.
  const order = rep % 2 ? [...stages].reverse() : stages;
  for (const s of order) {
    begin(`rep ${rep} ${s} opens`);
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
    const page = (open[s] = await context.newPage());
    page.on('pageerror', (e) => console.log(s, 'page error', e.message));
    await page.goto(urls[s] + '?t=2026-08-12T21:30:00Z&rate=0');
    await page.waitForFunction(() => 'lab' in window);
    if (!rep) console.log(s, JSON.stringify(await page.evaluate(() => (window as unknown as Lab).lab.checks())));
  }
  const names = await open.old.evaluate(() => (window as unknown as Lab).lab.names);
  for (const [i, name] of names.entries()) {
    const all = times.get(name) ?? { old: [], now: [], again: [] };
    times.set(name, all);
    const here: Record<Stage, number[]> = { old: [], now: [], again: [] };
    const time = (s: Stage, ms: number) => (begin(`rep ${rep} ${s} ${name}`), open[s]).evaluate(([i, ms]) => (window as unknown as Lab).lab.time(i!, ms!), [i, ms]);
    for (const s of order) await time(s, 60);
    for (let r = 0; r < ROUNDS; r++) for (const s of r % 2 ? [...order].reverse() : order) here[s].push(await time(s, 12));
    for (const s of stages) all[s].push(median(here[s]));
  }
  for (const s of order) {
    begin(`rep ${rep} ${s} memory`);
    const cdp = await open[s].context().newCDPSession(open[s]);
    await cdp.send('HeapProfiler.enable');
    for (const [k, kind] of (await open[s].evaluate(() => (window as unknown as Lab).lab.held)).entries()) {
      const hold = (n: number) => open[s].evaluate(([n, k]) => (window as unknown as Lab).lab.hold(n!, k!), [n, k]);
      await hold(100);
      const before = await heap(cdp);
      await hold(HELD);
      const all = bytes.get(kind) ?? { old: [], now: [], again: [] };
      bytes.set(kind, all);
      all[s].push(((await heap(cdp)) - before) / HELD);
    }
    await open[s].context().close();
  }
}
await browser.close();
for (const s of servers) await s.close();
const measured: Measured[] = [];
const say = (name: string, unit: string, of: Record<Stage, number[]>, least: number) => {
  const [old, now, again] = stages.map((s) => median(of[s])) as [number, number, number];
  measured.push({ name, unit, old, now, again, least });
  console.log(`${name}: ${[old, now, again].map((v) => Number(v.toPrecision(4))).join(' → ')} ${unit}  (${of.old.map((v) => v.toPrecision(3)).join(' ')} | ${of.now.map((v) => v.toPrecision(3)).join(' ')})`);
};
for (const [name, of] of times) say(name, 'µs', of, 0);
for (const [kind, of] of bytes) say('memory · ' + kind, 'B', of, 2);
const commit = (cwd: string) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(`${root}checks/out/perf-quant-${run}.json`, JSON.stringify({ part: 'quant', run, old: commit(base), now: commit(root), machine: cpus()[0]?.model ?? '', measured }, null, 1));
process.exit(0);
