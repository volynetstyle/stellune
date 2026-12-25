// The dark cloud Barnard 68 in the bench's turning night, and its picture by two builds.
//   node --experimental-transform-types checks/cloud.mts where <name>=<checkout> …     its place, and whether the land hides it
//   node --experimental-transform-types checks/cloud.mts same <name>=<checkout> <name>=<checkout>    the two pictures
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { launchChrome } from './browser.mts';

const [what, ...named] = process.argv.slice(2) as [string, ...string[]];
const browser = await launchChrome();
let port = 5900;
const open = async (dir: string, query: string, width: number, height: number) => {
  const path = resolve(dir),
    server = await createServer({
      root: path,
      configFile: path + '/vite.config.ts',
      logLevel: 'error',
      cacheDir: path + '/.tmp/vite-cloud',
      server: { port: port++, strictPort: false, watch: null, fs: { strict: false } },
    });
  await server.listen();
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.goto(`${server.resolvedUrls!.local[0]!}sky/?${query}`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
  const error = await page.evaluate(() => document.body.dataset.error);
  if (error) throw Error(`${dir}: ${error}`);
  return { page, server };
};
const builds = named.map((a) => a.split('=') as [string, string]);
if (what === 'where') {
  await Promise.all(
    builds.map(async ([name, dir]) => {
      const { page, server } = await open(dir, 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120&rate=0&labels=0&presentation=native', 320, 180);
      const seen = await page.evaluate(async () => {
        const { renderer: r, state } = (window as any).stellune;
        const { mulTransposeInto } = await import(new URL('/src/astro/vec.ts', location.href).href);
        const { project } = await import(new URL('/src/render/projection.ts', location.href).href);
        const apparent = r.atmosphere.apparentInto(mulTransposeInto([0, 0, 1], r.frame.lighting.enuToGalactic, r.scene.screenCones[0].axis), true, [0, 0, 1]);
        const { elevations, bins } = r.landscape,
          azimuth = (Math.atan2(apparent[0], apparent[1]) + 2 * Math.PI) % (2 * Math.PI),
          deg = 180 / Math.PI;
        return {
          elevation: Math.asin(apparent[2]) * deg,
          azimuth: azimuth * deg,
          land: elevations[Math.floor((azimuth / (2 * Math.PI)) * bins)] * deg,
          hidden: r.terrainHides(apparent),
          'in a view of 1920 × 1080 at frames 0, 160, 400': [0, 160, 400]
            .map((n) => project(apparent, { ...state.view, azimuth: state.view.azimuth + 0.002 * n }, 1920, 1080)?.map(Math.round).join(' '))
            .join(' | '),
        };
      });
      console.log(name, seen);
      await page.close();
      await server.close();
    }),
  );
} else {
  const VIEWS: [string, string][] = [
    ...[0.2, 1, 3, 5, 8, 12, 24, 45, 60, 90, 120].map((fov): [string, string] => [`B 68 high, ${fov}°`, `t=2026-06-14T00:00:00Z&lat=-24&lon=0&look=B%2068&fov=${fov}&terrain=0`]),
    ['the night of the bench', 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120'],
  ];
  const pages = await Promise.all(builds.map(([, dir]) => open(dir, `${VIEWS[0]![1]}&rate=0&labels=0&presentation=native`, 960, 540)));
  const rows = [];
  for (const [name, query] of VIEWS) {
    const [a, b] = await Promise.all(
      pages.map(({ page }) =>
        page.evaluate(async (q) => {
          const app = (window as any).stellune;
          await app.show(q + '&rate=0&labels=0&presentation=native');
          const r = app.renderer,
            { width, height } = r.view,
            [scene, light] = await Promise.all([r.readScene(0, 0, width, height), r.readAdaptation()]);
          return { data: Array.from(scene.data as Float32Array), exposure: light[13] as number, width };
        }, query),
      ),
    );
    let differ = 0,
      worst = 0,
      at = '';
    for (let p = 0; p < a!.data.length; p += 4) {
      let d = 0;
      for (let c = 0; c < 4; c++) {
        const x = a!.data[p + c]!,
          y = b!.data[p + c]!;
        if (x !== y) d = Math.max(d, Math.abs(x - y) / Math.max(x, y));
      }
      if (d) differ++;
      if (d > worst) [worst, at] = [d, `${(p / 4) % a!.width}, ${Math.floor(p / 4 / a!.width)}`];
    }
    rows.push({ view: name, 'pixels that differ': differ, 'worst, %': +(100 * worst).toFixed(4), at, 'exposure, %': +(100 * (b!.exposure / a!.exposure - 1)).toFixed(6) });
  }
  console.table(rows);
  for (const { page, server } of pages) {
    await page.close();
    await server.close();
  }
}
await browser.close();
