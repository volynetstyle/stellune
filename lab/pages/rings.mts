// The dark cloud by rings against master: where it stands in the scenes of the bench, and its picture at many fields of view.
//   node --experimental-transform-types rings.mts where|same <checkout of master> <checkout with the rings>
import { resolve } from 'node:path';
import { createServer } from 'vite';
const { launchChrome } = await import('file://' + resolve('checks/browser.mts'));

const [what, ...dirs] = process.argv.slice(2) as [string, string, string];
const browser = await launchChrome();
const open = async (dir: string, i: number, query: string, width: number, height: number) => {
  const path = resolve(dir),
    server = await createServer({ root: path, configFile: path + '/vite.config.ts', logLevel: 'error', cacheDir: path + '/.tmp/vite-rings', server: { port: 5900 + i, strictPort: false, watch: null, fs: { strict: false } } });
  await server.listen();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.goto(`${server.resolvedUrls!.local[0]!}sky/?${query}&rate=0&labels=0&presentation=native`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
  const error = await page.evaluate(() => document.body.dataset.error);
  if (error) throw Error(`${dir}: ${error}`);
  return { page, server };
};
const NIGHT = 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120';
if (what === 'where') {
  const { page, server } = await open(dirs[0]!, 0, NIGHT, 320, 180);
  for (const az of [180, 0]) {
    const seen = await page.evaluate(async (az: number) => {
      const app = (window as any).stellune;
      await app.show(`t=2026-08-12T21:30:00Z&az=${az}&el=50&fov=120&rate=0&labels=0&presentation=native`);
      const { renderer: r, state } = app;
      const { mulTransposeInto } = await import(new URL('/src/astro/vec.ts', location.href).href);
      const { project } = await import(new URL('/src/render/projection.ts', location.href).href);
      const v = r.atmosphere.apparentInto(mulTransposeInto([0, 0, 1], r.frame.lighting.enuToGalactic, r.scene.screenCones[0].axis), true, [0, 0, 1]);
      const inside = (n: number) => {
        const p = project(v, { ...state.view, azimuth: state.view.azimuth + 0.002 * n }, 1920, 1080);
        return p && p[0] >= 0 && p[0] < 1920 && p[1] >= 0 && p[1] < 1080 ? p.map(Math.round).join(' ') : 'out of view';
      };
      return { az, elevation: (Math.asin(v[2]) * 180) / Math.PI, 'hidden by the land': r.terrainHides(v), 'at frames 0, 160, 400 of 1920 × 1080': [0, 160, 400].map(inside).join(' | ') };
    }, az);
    console.log(seen);
  }
  await page.close();
  await server.close();
} else {
  const VIEWS: [string, string][] = [
    ...[0.2, 1, 3, 5, 8, 12, 24, 45, 60, 90, 120].map((fov): [string, string] => [`B 68 high, ${fov}°`, `t=2026-06-14T00:00:00Z&lat=-24&lon=0&look=B%2068&fov=${fov}&terrain=0`]),
    ['the night of the bench', NIGHT],
  ];
  const pages = await Promise.all(dirs.map((dir, i) => open(dir, i, VIEWS[0]![1], 960, 540)));
  const rows = [];
  for (const [view, query] of VIEWS) {
    const [a, b] = await Promise.all(
      pages.map(({ page }) =>
        page.evaluate(async (q: string) => {
          const app = (window as any).stellune;
          await app.show(q + '&rate=0&labels=0&presentation=native');
          const r = app.renderer,
            { width, height } = r.view,
            [scene, light] = await Promise.all([r.readScene(0, 0, width, height), r.readAdaptation()]);
          return { data: Array.from(scene.data as Float32Array), exposure: light[13] as number, width };
        }, query),
      ),
    );
    let differ = 0, worst = 0, at = '';
    for (let p = 0; p < a!.data.length; p += 4) {
      let d = 0;
      for (let c = 0; c < 4; c++) {
        const x = a!.data[p + c]!, y = b!.data[p + c]!;
        if (x !== y) d = Math.max(d, Math.abs(x - y) / Math.max(x, y));
      }
      if (d) differ++;
      if (d > worst) [worst, at] = [d, `${(p / 4) % a!.width}, ${Math.floor(p / 4 / a!.width)}`];
    }
    rows.push({ view, 'pixels that differ': differ, 'worst, %': +(100 * worst).toFixed(4), at, 'exposure, %': +(100 * (b!.exposure / a!.exposure - 1)).toFixed(6) });
  }
  console.table(rows);
  for (const { page, server } of pages) {
    await page.close();
    await server.close();
  }
}
await browser.close();
