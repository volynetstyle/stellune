// GPU regression for a scene that used to depend on whether the Milky Way texture had ever loaded.
import assert from 'node:assert/strict';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import { benign, launchChrome, startServer } from './browser.mts';

const common = 'rate=0&terrain=0&labels=0&glare=1&az=0&el=90&fov=20';
const day = `t=2026-09-11T15:40:00Z&${common}`;
const night = `t=2026-09-11T19:00:00Z&${common}`;
const galaxy = '**/data/milkyway.avif';
type App = { renderer: RenderState & Inspected; show(query: string): Promise<void>; sky: { instant: { utcMs: number } } };

const { server, url } = await startServer(5197);
const browser = await launchChrome();
let release!: () => void;
const gate = new Promise<void>((resolve) => { release = resolve; });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => { if (m.type() === 'error' && !benign(m.text())) errors.push(m.text()); });
  let requests = 0;
  await page.route(galaxy, async (route) => {
    requests++;
    await gate;
    await route.continue();
  });
  await page.goto(`${url}?${day}`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  const show = (query: string) => page.evaluate((q) => (window as unknown as { stellune: App }).stellune.show(q), query);
  const read = () => page.evaluate(async () => {
    const { renderer } = (window as unknown as { stellune: App }).stellune;
    const { width, height } = renderer.targets!;
    const read = (target: 'scene' | 'mask') => renderer.readScene(width / 2 - 6, height / 2 - 6, 12, 12, target);
    const [adaptation, scene, mask] = await Promise.all([renderer.readAdaptation(), read('scene'), read('mask')]);
    return { physical: Array.from(scene.data, (v) => v / adaptation[13]!), mask: Array.from(mask.data) };
  });
  await show(day);
  const coldDay = await read();
  assert.equal(requests, 0, 'Daylight must not request the Galactic map');
  assert.ok(coldDay.physical.every(Number.isFinite) && coldDay.physical.some((channel) => channel > 0));

  const requested = page.waitForRequest(galaxy, { timeout: 180_000 });
  const showNight = show(night);
  await Promise.race([requested, showNight.then(() => {
    assert.ok(requests > 0, 'The night sky must request its Galactic map');
  })]);
  await page.waitForFunction((utcMs) => {
    const app = (window as unknown as { stellune: App }).stellune;
    return app.sky.instant.utcMs === utcMs && app.renderer.frame.lighting.sky === app.sky;
  }, Date.parse('2026-09-11T19:00:00Z'), { timeout: 180_000 });
  release();
  await showNight;
  const litNight = await read();
  await show(night + '&milkyway=0');
  const unlitNight = await read();
  assert.ok(litNight.physical.some((channel, i) => i % 4 === 1 && channel > unlitNight.physical[i]! + 1e-5),
    'A resident Milky Way must contribute luminance at night');
  assert.deepEqual(litNight.mask, unlitNight.mask, 'The map must leave the sky mask intact');

  await show(day);
  assert.deepEqual(await read(), coldDay, 'The physical daytime patch and mask must be identical before and after the map arrives');
  await show(night);
  assert.deepEqual(await read(), litNight, 'Returning to the night sky must restore the original Galactic contribution');
  assert.equal(requests, 1, 'The map should be reused when the night sky returns');
  const field = 't=2026-06-14T00:00:00Z&lat=-24&lon=0&rate=0&look=B%2068&fov=0.2&terrain=0&refraction=0&labels=0';
  await page.goto(url + '?' + field);
  await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 180000 });
  const sample = async (enabled: number) => {
    await show(field + '&milkyway=' + enabled);
    return page.evaluate(async () => {
      const { renderer: r } = (window as unknown as { stellune: App }).stellune;
      const [row, a] = await Promise.all([r.readScene(220, 180, 201, 1, 'scene'), r.readAdaptation()]);
      return Array.from(row.data.filter((_, i) => i % 4 === 1), v => v / a[13]!);
    });
  };
  const on = await sample(1), off = await sample(0);
  const signal = on.map((y, i) => y - off[i]!);
  const outside = Math.min(signal[0]!, signal[200]!);
  console.log('Galactic Y outside and through screen', outside, signal[100]);
  assert.ok(outside > 1e-5 && Math.abs(signal[100]!) < .01 * outside);
  assert.ok(off[100]! > 0, 'Local sky remains visible');
  assert.deepEqual(errors, []);
} finally {
  release();
  await browser.close();
  await server.close();
}
console.log('ok: daylight is identical before and after the map loads, and night reuses the map');
