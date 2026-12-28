// How many fresh pages run the core slowly: 1.5.1, 1.6.0, and 1.6.0 with every const made a let.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type Plugin } from 'vite';
import { launchChrome, root } from '../browser.mts';
import { median } from '../compare.ts';
const head = resolve(root), base = resolve(root, '../base'), PAGES = 20;
const code = readFileSync(join(root, 'checks/layers/harness.ts.txt'), 'utf8');
const swap: Plugin = { name: 'lab', enforce: 'pre', load: (id) => (/\/src\/app\/main\.ts$/.test(id.split('?')[0]!) ? code : undefined) };
let touched = 0;
const loose: Plugin = { name: 'loose', enforce: 'pre', transform: (text, id) => (/reflex-quant\/dist\/index\.js$/.test(id.split('?')[0]!) ? (touched++, text.replace(/\bconst\b/g, 'let')) : undefined) };
const VERSIONS = { '1.5.1': [base, [swap]], '1.6.0': [head, [swap]], '1.6.0 let': [head, [swap, loose]] } as const;
type V = keyof typeof VERSIONS;
const all = Object.keys(VERSIONS) as V[], urls = {} as Record<V, string>;
for (const [i, v] of all.entries()) {
  const [at, plugins] = VERSIONS[v], outDir = 'dist-lab' + i, config = { root: at, configFile: join(at, 'vite.config.ts'), logLevel: 'error' as const };
  process.chdir(at);
  await build({ ...config, plugins: [...plugins], build: { outDir, emptyOutDir: true } });
  for (const f of readdirSync(join(at, outDir, 'assets')).filter((f) => f.endsWith('.js'))) {
    const text = readFileSync(join(at, outDir, 'assets', f), 'utf8');
    if (text.includes('1073741822') || text.includes('1073741823')) console.log('built', v, f, text.length, 'const', text.match(/\bconst\b/g)?.length ?? 0, 'let', text.match(/\blet\b/g)?.length ?? 0);
  }
  await preview({ ...config, build: { outDir }, preview: { port: 5470 + i, strictPort: true, host: '127.0.0.1' } });
  urls[v] = `http://127.0.0.1:${5470 + i}/sky/`;
}
if (!touched) throw new Error('Nothing was made a let');
process.chdir(root);
interface Lab { lab: { names: string[]; time(i: number, ms: number): number } }
const browser = await launchChrome();
const seen: Record<string, Record<V, number[]>> = {};
for (let n = 0; n < PAGES; n++)
  for (let k = 0; k < 3; k++) {
    const v = all[(n + k) % 3]!;
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' }), page = await context.newPage();
    await page.goto(urls[v] + '?t=2026-08-12T21:30:00Z&rate=0');
    await page.waitForFunction(() => 'lab' in window);
    const names = await page.evaluate(() => (window as unknown as Lab).lab.names);
    for (const [i, name] of names.entries()) {
      // The panels come first, as in the measurement before, and are not what is asked here.
      const rounds: number[] = [];
      for (let r = 0; r < (name.startsWith('core') ? 6 : 1); r++) rounds.push(await page.evaluate(([i, ms]) => (window as unknown as Lab).lab.time(i!, ms!), [i, r ? 8 : 50]));
      if (rounds.length > 1) ((seen[name] ??= { '1.5.1': [], '1.6.0': [], '1.6.0 let': [] })[v]).push(median(rounds.slice(1)));
    }
    await context.close();
  }
await browser.close();
console.log('machine', cpus()[0]?.model);
for (const [name, of] of Object.entries(seen)) {
  const usual = median(of['1.5.1']);
  for (const v of all) console.log(`spread ${name} | ${v} | median ${(median(of[v]) * 1000).toFixed(2)} ns | slow ${of[v].filter((t) => t > 1.35 * usual).length} of ${of[v].length} | ${[...of[v]].sort((a, b) => a - b).map((t) => (t * 1000).toFixed(2)).join(' ')}`);
}
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(root + 'checks/out/spread.json', JSON.stringify({ machine: cpus()[0]?.model, seen }));
process.exit(0);
