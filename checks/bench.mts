// Frame and per-pass GPU timings of fixed scenes (timestamp queries), for CI. Writes checks/out/bench.json and a
// Markdown table (checks/out/bench.md, appended to $GITHUB_STEP_SUMMARY when set).
//   node --experimental-strip-types checks/bench.mts [seconds]
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { benign, launchChrome, root, startServer } from './browser.mts';

const seconds = Number(process.argv[2] ?? 8);
const SCENES: Record<string, string> = {
  // Daylight landscape: the photographed ground, lit by the Sun and sky.
  'day-landscape': 't=2026-06-21T09:30:00Z&az=180&el=10&fov=70',
  // Moonless night, wide: the star cull and draw dominate.
  'night-wide': 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120',
  // Time running at 1 h/s through sunset: the sky is recomputed every frame.
  'sunset-running': 't=2026-06-21T17:40:00Z&az=310&el=5&fov=70&rate=3600',
};
const out = `${root}checks/out`;
mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5183);
const browser = await launchChrome();
const results: Record<string, unknown> = {};
let failed = false;
try {
  for (const [name, params] of Object.entries(SCENES)) {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    page.on('console', (m) => { if (m.type() === 'error' && !benign(m.text())) { console.error(`${name}: ${m.text().slice(0, 300)}`); failed = true; } });
    const rate = params.includes('rate=') ? '' : '&rate=0';
    await page.goto(`${url}?${params}${rate}&bench=${seconds}&labels=0`);
    await page.waitForFunction(() => document.body.dataset.bench || document.body.dataset.error, null, { timeout: 600_000 });
    const error = await page.evaluate(() => document.body.dataset.error);
    if (error) { console.error(`${name}: ${error}`); failed = true; }
    results[name] = JSON.parse((await page.evaluate(() => document.body.dataset.bench)) ?? '{}');
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(`${out}/bench.json`, JSON.stringify(results, null, 1));

type Stat = { median: number; p95: number; count: number };
type Bench = { adapter: string; resolution: number[]; timestamps: boolean; frameInterval: Stat; cpuRender: Stat; passes: Record<string, Stat> };
const f = (x: number | undefined) => (x === undefined ? '' : x.toFixed(x < 1 ? 3 : 2));
let md = `## Stellune GPU bench (${seconds} s per scene)\n\n`;
for (const [name, r] of Object.entries(results as Record<string, Bench>)) {
  md += `### ${name}\n\n${r.adapter || 'unknown adapter'} · ${r.resolution?.join('×')} · frame ${f(r.frameInterval?.median)} ms (p95 ${f(r.frameInterval?.p95)}) · CPU ${f(r.cpuRender?.median)} ms\n\n`;
  if (r.timestamps) {
    md += '| pass | median ms | p95 ms | runs |\n|---|---:|---:|---:|\n';
    for (const [pass, s] of Object.entries(r.passes)) md += `| ${pass} | ${f(s.median)} | ${f(s.p95)} | ${s.count} |\n`;
  } else md += '_timestamp queries unavailable_\n';
  md += '\n';
}
writeFileSync(`${out}/bench.md`, md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
console.log(md);
if (failed) process.exit(1);
