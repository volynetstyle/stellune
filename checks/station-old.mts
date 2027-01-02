// The space station in the planetarium: in the days around now it is in the sky unasked, as a point with its name, and nobody
// outside the site hears of it. On other days nobody is asked for its way before the reader looks for it; then its card tells its
// passes and calls its brightness an estimate, its path is over the sky, and it is a light in the picture. Its way is played from
// tests/fixtures: no check depends on the day.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { Page } from 'playwright-core';
import sharp from 'sharp';
import { benign, drawAgain, launchChrome, openSky, root, startServer } from './browser.mts';
import { playNear, playStation, STATION_FILE } from './station-files.mts';

const out = root + 'checks/out/';
mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5261);
const browser = await launchChrome();
interface Scope {
  stellune: {
    state: { rate: number; utcMs: number; view: { azimuth: number; elevation: number } };
    names(): { text: string }[];
    sky: { station?: { magnitude?: number; direction: number[] } };
  };
}
const station = (page: Page) => page.evaluate(() => (window as unknown as Scope).stellune.sky.station);
const settle = (page: Page) => page.waitForTimeout(1500);
/** The brightest pixel around the middle of the picture alone, without what is drawn over it. */
async function middle(page: Page) {
  await page.addStyleTag({ content: '#labels, .moving-name, #panel { visibility: hidden !important }' });
  const { width, height } = page.viewportSize()!;
  const { data } = await sharp(
    await page.screenshot({ clip: { x: width / 2 - 6, y: height / 2 - 6, width: 12, height: 12 } }),
  )
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const values = [...data].sort((a, b) => a - b);
  return { most: values.at(-1)!, usual: values[values.length >> 1]! };
}

try {
  const context = await browser.newContext({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
  const asked = await playStation(context),
    errors: string[] = [];
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => m.type() === 'error' && !benign(m.text()) && errors.push(m.text()));
  // Toronto, hours before the pass of 29 December 2026 that NASA lists for 11:06 UTC: 88° high, four minutes long.
  await openSky(page, url + '?t=2026-12-29T02:00:00Z&lat=43.6532&lon=-79.3832&h=76&fov=60&rate=0');
  await settle(page);
  assert.deepEqual(asked, [], 'nobody is asked before the reader looks for it');

  await page.keyboard.press('/');
  await page.locator('dialog input').fill('ISS');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#target h2')!.textContent === 'International Space Station');
  const passes = page.locator('nav[aria-label="Passes of the space station"] button');
  await passes.first().waitFor({ timeout: 60_000 });
  assert.deepEqual(asked, ['manifest.json', STATION_FILE]);
  const card = await page.locator('#target').innerText();
  console.log(card);
  assert.match(card, /about −?\d\.\d ± 1 mag, an estimate/, 'its brightness is called an estimate, with its spread');
  assert.match(card, /our estimate and no forecast/);
  assert.match(card, /ESO, programme 60\.A-9300/);
  await settle(page);
  await page.screenshot({ path: out + 'station-before.png' });

  const list = await passes.allInnerTexts();
  const listed = list.findIndex((text) => text.includes('· 88°') || text.includes('· 87°'));
  assert.ok(listed >= 0, `the pass that NASA lists is among ${list.join(' | ')}`);
  await passes.nth(listed).click();
  // The middle of the pass, which stands still.
  await page.evaluate(() => {
    const { state } = (window as unknown as Scope).stellune;
    state.rate = 0;
    state.utcMs += 50_000;
  });
  await page.waitForFunction(() => (window as unknown as Scope).stellune.sky.station!.direction[2]! > 0.3);
  await drawAgain(page);
  await page.waitForTimeout(4000);
  const seen = (await station(page))!;
  assert.ok(seen.magnitude! > -5 && seen.magnitude! < 1, `V ${seen.magnitude}`);
  const names = await page.evaluate(() => (window as unknown as Scope).stellune.names().map((n) => n.text));
  assert.ok(names.includes('International Space Station'), 'its name is beside it');
  const now = await page.locator('#target').innerText();
  assert.match(now, /Brightness now\s+about −?\d\.\d ± 1 mag, an estimate/);
  await page.screenshot({ path: out + 'station-pass.png' });
  const { most, usual } = await middle(page);
  console.log({ most, usual, magnitude: seen.magnitude });
  assert.ok(most > 150 && most - usual > 80, `a light in the middle of the view: ${most} over ${usual}`);
  assert.equal(errors.length, 0, errors.join());
  console.log('The space station is found, told and seen.');
  await context.close();

  // ---------------------------------------------------------------- unasked
  const unasked = await browser.newContext({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
  const outside = await playStation(unasked),
    near = await playNear(unasked),
    here = await unasked.newPage();
  here.on('pageerror', (error) => errors.push(error.message));
  // The day of the same pass.
  const high = Date.parse('2026-12-29T11:08:00Z');
  await here.clock.setFixedTime(high);
  const at = (utcMs: number) =>
    here.evaluate((utcMs) => void ((window as unknown as Scope).stellune.state.utcMs = utcMs), utcMs);
  await here.addInitScript(() => { const w = globalThis as any; w.drawn = 0; const n = window.requestAnimationFrame; window.requestAnimationFrame = (f) => n.call(window, (t) => { w.drawn++; f(t); }); });
  await openSky(here, url + '?t=2026-12-29T09:00:00Z&lat=43.6532&lon=-79.3832&h=76&fov=60&rate=0&near=1');
  await settle(here);
  assert.equal(await station(here), undefined, 'there is no station to place while it is down');
  await at(high);
  { const t0 = performance.now(), f0 = await here.evaluate(() => (globalThis as any).drawn); await here.waitForFunction(() => (window as unknown as Scope).stellune.sky.station, null, { timeout: 200_000 }); console.log("WAIT", Math.round(performance.now() - t0), "ms, frames", (await here.evaluate(() => (globalThis as any).drawn)) - f0); }
  await here.evaluate(() => {
    const { state, sky } = (window as unknown as Scope).stellune,
      [x, y, z] = sky.station!.direction;
    state.view.azimuth = Math.atan2(x!, y!);
    state.view.elevation = Math.asin(z!) - 0.1;
  });
  await drawAgain(here);
  await here.waitForTimeout(3000);
  const shown = await here.evaluate(() => (window as unknown as Scope).stellune.names().map((n) => n.text));
  assert.ok(shown.includes('International Space Station'), `its name among ${shown.join(', ')}`);
  await here.screenshot({ path: out + 'station-unasked.png' });
  // An hour later it is over the other side of the Earth.
  await at(high + 3_600_000);
  { const t0 = performance.now(), f0 = await here.evaluate(() => (globalThis as any).drawn); await here.waitForFunction(() => !(window as unknown as Scope).stellune.sky.station, null, { timeout: 200_000 }); console.log("WAIT", Math.round(performance.now() - t0), "ms, frames", (await here.evaluate(() => (globalThis as any).drawn)) - f0); }
  await at(high);
  { const t0 = performance.now(), f0 = await here.evaluate(() => (globalThis as any).drawn); await here.waitForFunction(() => (window as unknown as Scope).stellune.sky.station, null, { timeout: 200_000 }); console.log("WAIT", Math.round(performance.now() - t0), "ms, frames", (await here.evaluate(() => (globalThis as any).drawn)) - f0); }
  assert.deepEqual(outside, [], 'nobody outside the site is asked');
  // Chosen, it has its card from what is there already.
  await here.keyboard.press('/');
  await here.locator('dialog input').fill('ISS');
  await here.keyboard.press('Enter');
  await here.locator('nav[aria-label="Passes of the space station"] button').first().waitFor({ timeout: 60_000 });
  assert.equal(near.length, 1, 'its days are fetched once');
  await here.screenshot({ path: out + 'station-unasked-chosen.png' });
  // Nothing comes of a file that is not there.
  await unasked.close();
  const without = await browser.newContext({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
  await without.route('**/data/station.bin', (route) => route.fulfill({ status: 404 }));
  const plain = await without.newPage();
  plain.on('pageerror', (error) => errors.push(error.message));
  await plain.clock.setFixedTime(high);
  await openSky(plain, url + '?t=2026-12-29T11:08:00Z&lat=43.6532&lon=-79.3832&h=76&fov=60&rate=0&near=1');
  await settle(plain);
  assert.equal(await station(plain), undefined);
  assert.equal(await plain.evaluate(() => document.body.dataset.error), undefined);
  assert.deepEqual(errors, []);
  console.log('It is in the sky unasked while it is up, and only then.');
} finally {
  await browser.close();
  await server.close();
}
