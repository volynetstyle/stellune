// A phone baseline by emulation, for CI: what limits a low-end phone, measured before anything is optimised.
// The emulated phone is a Redmi 13C class device: 360 × 800 CSS px at DPR 2 (720 × 1600), touch, and the page's main
// thread slowed 4× by Chrome's CPU throttling (Helio G85 against a desktop core). The same scenes run as a desktop
// control (1920 × 1080, DPR 1, no throttling). Writes checks/out/phone.json and checks/out/phone.md (also appended to
// $GITHUB_STEP_SUMMARY).
//
// What emulation cannot give: the phone's GPU (on CI the GPU is SwiftShader, a CPU renderer, for both rows), its
// thermal throttling, and its browser. The GPU rows therefore compare work between the two rows, not phone timings.
//   node --experimental-strip-types checks/phone.mts [seconds]
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { benign, launchChrome, root, startServer } from './browser.mts';
import { BENCH_SCENES, COST_SCENES } from './scenes.mts';

const seconds = Number(process.argv[2] ?? 8);
const CPU_SLOWDOWN = 4;
const out = `${root}checks/out`;
mkdirSync(out, { recursive: true });
const scenes: Record<string, string> = { ...COST_SCENES, 'sunset-running': BENCH_SCENES['sunset-running']! };
const devices = {
  phone: {
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    slow: CPU_SLOWDOWN,
  },
  desktop: { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false, slow: 1 },
};
type Stat = { median: number; p95: number; count: number };
type Bench = {
  adapter: string;
  resolution: number[];
  timestamps: boolean;
  frameInterval: Stat;
  cpuRender: Stat;
  passes: Record<string, Stat>;
};
type Row = Bench & { coldStartMs: number; heapMb?: number };

const { server, url } = await startServer(5191);
const browser = await launchChrome();
const results: Record<string, Record<string, Row>> = { phone: {}, desktop: {} };
let failed = false;
try {
  for (const [device, { slow, ...options }] of Object.entries(devices)) {
    for (const [name, params] of Object.entries(scenes)) {
      const context = await browser.newContext(options);
      const page = await context.newPage();
      page.on('console', (m) => {
        if (m.type() === 'error' && !benign(m.text())) {
          console.error(`${device} ${name}: ${m.text().slice(0, 300)}`);
          failed = true;
        }
      });
      if (slow > 1) {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
      }
      const rate = params.includes('rate=') ? '' : '&rate=0';
      const start = Date.now();
      await page.goto(`${url}?${params}${rate}&bench=${seconds}&labels=0`);
      await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
        timeout: 600_000,
      });
      const coldStartMs = Date.now() - start;
      await page.waitForFunction(() => document.body.dataset.bench || document.body.dataset.error, null, {
        timeout: 900_000,
      });
      const error = await page.evaluate(() => document.body.dataset.error);
      if (error) {
        console.error(`${device} ${name}: ${error}`);
        failed = true;
      }
      const bench = JSON.parse((await page.evaluate(() => document.body.dataset.bench)) ?? '{}') as Bench;
      const heapMb = await page.evaluate(() => {
        const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
        return m ? m.usedJSHeapSize / 2 ** 20 : undefined;
      });
      results[device]![name] = { ...bench, coldStartMs, heapMb };
      console.log(`${device} ${name}: frame ${bench.frameInterval?.median?.toFixed(1)} ms, cold ${coldStartMs} ms`);
      await context.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(`${out}/phone.json`, JSON.stringify(results, null, 1));

const f = (x: number | undefined) => (x === undefined || !Number.isFinite(x) ? '' : x.toFixed(x < 10 ? 2 : 0));
let md = `## Phone baseline by emulation (${seconds} s per scene)\n\n`;
md += `Phone: 360×800 CSS px, DPR 2, CPU ${CPU_SLOWDOWN}× slower. Desktop: 1920×1080, DPR 1. GPU on both: the runner's (SwiftShader on CI).\n\n`;
md +=
  '| scene | device | canvas | cold start ms | frame p50 ms | frame p95 ms | CPU render p50 ms | CPU p95 ms | GPU passes Σp50 ms | heap MB |\n';
md += '|---|---|---|---:|---:|---:|---:|---:|---:|---:|\n';
for (const name of Object.keys(scenes))
  for (const device of Object.keys(devices)) {
    const r = results[device]![name];
    if (!r) continue;
    const gpu = r.timestamps ? Object.values(r.passes).reduce((s, p) => s + p.median, 0) : undefined;
    md += `| ${name} | ${device} | ${r.resolution?.join('×')} | ${r.coldStartMs} | ${f(r.frameInterval?.median)} | ${f(r.frameInterval?.p95)} | ${f(r.cpuRender?.median)} | ${f(r.cpuRender?.p95)} | ${f(gpu)} | ${f(r.heapMb)} |\n`;
  }
md += '\n### GPU passes, phone ÷ desktop (median)\n\n';
for (const name of Object.keys(scenes)) {
  const p = results.phone![name],
    d = results.desktop![name];
  if (!p?.timestamps || !d?.timestamps) continue;
  md +=
    `**${name}**: ` +
    Object.entries(p.passes)
      .sort((a, b) => b[1].median - a[1].median)
      .slice(0, 6)
      .map(([pass, s]) => `${pass} ${f(s.median)} ms (×${f(s.median / (d.passes[pass]?.median ?? NaN))})`)
      .join(', ') +
    '\n\n';
}
writeFileSync(`${out}/phone.md`, md);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
console.log(md);
if (failed) process.exit(1);
