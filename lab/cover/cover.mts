// How the pixels of a view fall by the land's coverage, in several builds: what the scene pass must do for each of them.
//   node --experimental-transform-types checks/cover.mts <name>=<checkout> … [--size 1920x1080]
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { launchChrome } from './browser.mts';

const i = process.argv.indexOf('--size'),
  [width, height] = (i < 0 ? '1920x1080' : process.argv[i + 1]!).split('x').map(Number) as [number, number];
const VIEWS: Record<string, string> = {
  night: 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120',
  'night, turned 46°': 't=2026-08-12T21:30:00Z&az=226&el=50&fov=120',
  day: 't=2026-06-21T09:30:00Z&az=180&el=10&fov=70',
};
// The class of a pixel in place of its colour. Every replacement must be found once.
const EDITS: [string, string][] = [
  ['if (dir.z > sin(frame.landscape.x) + 2.0 * frame.pixelAngle) { return Ground(vec4f(0.0), 0.0); }', 'if (dir.z > sin(frame.landscape.x) + 2.0 * frame.pixelAngle) { return Ground(vec4f(0.0), -3.0); }'],
  ['bins - 1u)] + 2.0 * frame.pixelAngle) {\\n    return Ground(vec4f(0.0), 0.0);', 'bins - 1u)] + 2.0 * frame.pixelAngle) {\\n    return Ground(vec4f(0.0), -2.0);'],
  ['return Observed(min(colour * adaptation[3].y, vec4f(65000.0)), skyMask, lunarLight);',
   'return Observed(vec4f(select(select(select(select(4.0, 3.0, ground.cover < 1.0), 2.0, ground.cover == 0.0), 1.0, ground.cover == -2.0), 0.0, ground.cover == -3.0), select(0.0, 1e3 * (1.0 - ground.cover), ground.cover > 0.0), 0.0, 1.0) + 1e-30 * colour, skyMask, lunarLight);'],
];
const browser = await launchChrome();
let port = 5800;
for (const [name, dir] of process.argv.slice(2).filter((a) => /^[\w-]+=/.test(a)).map((a) => a.split('=') as [string, string])) {
  const path = resolve(dir),
    server = await createServer({
      root: path,
      configFile: path + '/vite.config.ts',
      logLevel: 'error',
      cacheDir: path + '/.tmp/vite-cover',
      server: { port: port++, strictPort: false, watch: null, fs: { strict: false } },
    });
  await server.listen();
  for (const [view, query] of Object.entries(VIEWS)) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    let edited = 0;
    await page.route(/scene\.wgsl/, async (route) => {
      const response = await route.fetch();
      let body = await response.text();
      for (const [from, to] of EDITS) {
        if (body.split(from).length !== 2) continue;
        body = body.replace(from, to);
        edited++;
      }
      await route.fulfill({ response, body });
    });
    await page.goto(`${server.resolvedUrls!.local[0]!}sky/?${query}&rate=0&labels=0&presentation=native`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
    const error = await page.evaluate(() => document.body.dataset.error);
    if (error || edited !== EDITS.length) throw Error(`${name}: ${error ?? `${edited} edits of ${EDITS.length}`}`);
    const seen = await page.evaluate(async () => {
      const { renderer: r } = (window as any).stellune,
        { width, height } = r.view,
        { data } = await r.readScene(0, 0, width, height);
      const classes = [0, 0, 0, 0, 0],
        steps = [0, 0, 0, 0];
      for (let k = 0; k < width * height; k++) {
        const c = Math.round(data[4 * k]);
        classes[c]++;
        // How far from whole: under a thousandth, up to 1.5 steps of 1/255, up to 10 of them, more.
        if (c === 3) steps[data[4 * k + 1] < 1 ? 0 : data[4 * k + 1] < 5.9 ? 1 : data[4 * k + 1] < 39 ? 2 : 3]++;
      }
      const all = width * height;
      return { classes: classes.map((v) => +((100 * v) / all).toFixed(2)), steps: steps.map((v) => +((100 * v) / all).toFixed(3)), levels: r.landscape.texture.mipLevelCount, format: r.landscape.format };
    });
    const [above, over, clear, partly, whole] = seen.classes;
    console.log(`${name.padEnd(9)} ${view.padEnd(18)} sky ${(above! + over!).toFixed(2)} %, land sampled and clear ${clear}, partly ${partly} (by < 0.001: ${seen.steps[0]}, one step: ${seen.steps[1]}, ten: ${seen.steps[2]}, more: ${seen.steps[3]}), whole ${whole}   ${seen.format}, ${seen.levels} levels`);
    await page.close();
  }
  await server.close();
}
await browser.close();
