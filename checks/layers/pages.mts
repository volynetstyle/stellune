// How many fresh pages run the core slowly: Quant as installed here, and a build of it that ../base has instead.
//   node checks/layers/pages.mts [pages of each]
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { build, preview, type Plugin } from 'vite';
import { launchChrome, root } from '../browser.mts';
import { median } from '../compare.ts';
const head = resolve(root), base = resolve(root, '../base'), PAGES = Number(process.argv[2] ?? 30);
const code = readFileSync(join(root, 'checks/layers/harness.ts.txt'), 'utf8');
const swap: Plugin = { name: 'lab', enforce: 'pre', load: (id) => (/\/src\/app\/main\.ts$/.test(id.split('?')[0]!) ? code : undefined) };
const VERSIONS = { '1.6.0': [head, [swap]], next: [base, [swap]] } as const;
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
process.chdir(root);
interface Lab { lab: { names: string[]; time(i: number, ms: number): number } }
const browser = await launchChrome();
const seen: Record<string, Record<V, number[]>> = {};
for (let n = 0; n < PAGES; n++)
  for (let k = 0; k < 2; k++) {
    const v = all[(n + k) % 2]!;
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' }), page = await context.newPage();
    await page.goto(urls[v] + '?t=2026-08-12T21:30:00Z&rate=0');
    await page.waitForFunction(() => 'lab' in window);
    const names = await page.evaluate(() => (window as unknown as Lab).lab.names);
    for (const [i, name] of names.entries()) {
      // The panels come first, as in the measurement before, and are not what is asked here.
      const rounds: number[] = [];
      for (let r = 0; r < (name.startsWith('core') ? 6 : 1); r++) rounds.push(await page.evaluate(([i, ms]) => (window as unknown as Lab).lab.time(i!, ms!), [i, r ? 8 : 50]));
      if (rounds.length > 1) ((seen[name] ??= { '1.6.0': [], next: [] })[v]).push(median(rounds.slice(1)));
    }
    await context.close();
  }
await browser.close();
console.log('machine', cpus()[0]?.model);
for (const [name, of] of Object.entries(seen)) {
  // The fast ones: the first tenth of both.
  const both = [...of['1.6.0'], ...of.next].sort((a, b) => a - b), usual = median(both.slice(0, Math.ceil(both.length / 10)));
  for (const v of all) console.log(`pages ${name} | ${v} | median ${(median(of[v]) * 1000).toFixed(2)} ns | slow ${of[v].filter((t) => t > 1.35 * usual).length} of ${of[v].length} | ${[...of[v]].sort((a, b) => a - b).map((t) => (t * 1000).toFixed(2)).join(' ')}`);
}
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(root + 'checks/out/pages.json', JSON.stringify({ machine: cpus()[0]?.model, seen }));
process.exit(0);
