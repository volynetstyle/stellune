// Lab only: what a landscape costs beside Rogland, in turns on one machine: A B A B. The view takes in the ground, the
// outline and the sky, by day and by night.
//   node --experimental-strip-types checks/landcost.mts <id> [seconds]
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { benign, launchChrome, root, startServer } from './browser.mts';

const [id, seconds = '10'] = process.argv.slice(2) as [string, string?];
type Stat = { median: number; p95: number; count: number };
type Bench = { cpuRender: Stat; passes: Record<string, Stat> };
const scenes = {
  day: 't=2026-06-21T09:30:00Z&az=180&el=0&fov=70',
  night: 't=2026-08-12T21:30:00Z&az=180&el=10&fov=90',
};
const out = `${root}checks/out`;
mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5182);
const browser = await launchChrome();
const rows: { scene: string; land: string; bench: Bench }[] = [];
const errors: string[] = [];
try {
  for (const [scene, query] of Object.entries(scenes))
    for (const land of ['rogland', id, 'rogland', id]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
      page.on('console', (m) => {
        if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
      });
      await page.goto(`${url}?${query}&land=${land}&rate=0&labels=0&bench=${seconds}`);
      await page.waitForFunction(() => document.body.dataset.bench || document.body.dataset.error, null, {
        timeout: 300_000,
      });
      const [bench, error] = await page.evaluate(() => [document.body.dataset.bench, document.body.dataset.error]);
      if (error) errors.push(error);
      rows.push({ scene, land, bench: JSON.parse(bench ?? '{}') as Bench });
      await page.close();
    }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(`${out}/landcost-${id}.json`, JSON.stringify(rows, null, 1));
let md = `| scene | land | scene pass ms | all passes ms | CPU ms | runs |\n|---|---|--:|--:|--:|--:|\n`;
for (const { scene, land, bench } of rows) {
  const all = Object.values(bench.passes).reduce((sum, p) => sum + p.median, 0),
    own = bench.passes.scene;
  md += `| ${scene} | ${land} | ${own?.median.toFixed(1)} | ${all.toFixed(1)} | ${bench.cpuRender.median.toFixed(2)} | ${own?.count} |\n`;
}
console.log(md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
if (errors.length) {
  console.error([...new Set(errors)].slice(0, 5).join('\n'));
  process.exit(1);
}
