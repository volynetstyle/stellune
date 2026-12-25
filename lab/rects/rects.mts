// What the scene pass has to draw in each frame of the bench's turning night: the share of the view in the rectangles
// of the detailed pipeline, and the share that the land hides. Nothing is submitted to the GPU.
//   node --experimental-transform-types checks/rects.mts <checkout> …
import { createServer } from 'vite';
import { resolve } from 'node:path';
import { launchChrome } from './browser.mts';

const NIGHT = 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120',
  PAN = 0.002,
  FRAMES = 400,
  STEP = 8;
const browser = await launchChrome();
const table: Record<string, any[]> = {};
let port = 5600;
for (const dir of process.argv.slice(2)) {
  const path = resolve(dir),
    server = await createServer({
      root: path,
      configFile: path + '/vite.config.ts',
      logLevel: 'error',
      cacheDir: path + '/.tmp/vite-rects',
      server: { port: port++, strictPort: false, fs: { strict: false } },
    });
  await server.listen();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.addInitScript(() => (globalThis as any).skipFrames(true));
  await page.goto(`${server.resolvedUrls!.local[0]!}sky/?${NIGHT}&rate=0&labels=0&presentation=native`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
  const error = await page.evaluate(() => document.body.dataset.error);
  if (error) throw Error(error);
  const seen = await page.evaluate(
    async ({ PAN, FRAMES, STEP }) => {
      const { renderer: r, sky, state } = (window as any).stellune;
      const { unproject } = await import(new URL('/src/render/projection.ts', location.href).href);
      const render = r.render.bind(r);
      r.render = () => {};
      const rows = [];
      for (let n = 0; n <= FRAMES; n += STEP) {
        const view = { ...state.view, azimuth: state.view.azimuth + PAN * n };
        render(sky, view, state.options, 0, 10 + n / 60, 1);
        const { width, height } = r.view,
          s = r.scene;
        let land = 0,
          all = 0;
        for (let y = 10; y < height; y += 20)
          for (let x = 10; x < width; x += 20) {
            all++;
            if (r.terrainHides(unproject(x, y, view, width, height))) land++;
          }
        rows.push({
          n,
          detail: s.detailPixels / (width * height),
          whole: s.whole,
          rectangles: Array.from(s.bounds.slice(0, 4 * s.rectangles)).join(' '),
          land: land / all,
          moon: s.moonInView,
          flags: r.frame.flags,
        });
      }
      return { rows, bend: r.atmosphere.state.maxBending, ground: r.atmosphere.state.groundSin, horizon: r.frame.horizonSin, size: [r.view.width, r.view.height] };
    },
    { PAN, FRAMES, STEP },
  );
  console.log(dir, { ...seen, rows: undefined });
  table[dir] = seen.rows;
  await page.close();
  await server.close();
}
await browser.close();
const dirs = Object.keys(table),
  percent = (v: number) => (100 * v).toFixed(1).padStart(6);
console.log('frame'.padEnd(6), dirs.map((d) => `${d}: detail %, land %`.padEnd(34)).join(''));
for (let i = 0; i < table[dirs[0]!]!.length; i++)
  console.log(String(table[dirs[0]!]![i].n).padEnd(6), dirs.map((d) => { const r = table[d]![i]; return `${percent(r.detail)}${r.whole ? ' whole' : ''} ${percent(r.land)}  ${r.flags}${r.moon ? ' moon' : ''}`.padEnd(34); }).join(''));
for (const d of dirs) console.log(d, 'rectangles at 0, 200, 400:', [0, 200, 400].map((n) => table[d]!.find((r) => r.n === n).rectangles).join(' | '));
for (const d of dirs) {
  const kept = table[d]!.filter((r) => r.n >= 160), median = (k: string) => kept.map((r) => r[k]).sort((a: number, b: number) => a - b)[kept.length >> 1];
  console.log(d, `median of the timed frames: detail ${percent(median('detail'))} %, land ${percent(median('land'))} %`);
}
