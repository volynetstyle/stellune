// The space station in the planetarium. Chosen, its card tells its passes and calls its brightness an estimate, its path is over the
// sky, and it is a light in the picture. Unasked it is the same light with its name, in the days around now from the file of the
// site, of which nobody outside hears, and on any other day from the archive; and the sky of a moment is the same whatever the
// reader did before. Its way is played from tests/fixtures: no check depends on the day.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import type { Page } from 'playwright-core';
import sharp from 'sharp';
import { benign, drawAgain, launchChrome, openSky, root, startServer } from './browser.mts';
import { playNear, playStation, STATION_FILE } from './station-files.mts';

const out = root + 'checks/out/';
mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5261);
// It may ask the archive of the station, which is played. That of Gaia is for closer looks than these.
const browser = await launchChrome({ archive: true });
interface Scope {
  stellune: {
    state: { rate: number; utcMs: number; view: { azimuth: number; elevation: number } };
    names(): { text: string }[];
    sky: { instant: { utcMs: number }; station?: { magnitude?: number; direction: number[] } };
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
  await page.keyboard.press('/');
  await page.locator('dialog input').fill('ISS');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#target h2')!.textContent === 'International Space Station');
  const passes = page.locator('nav[aria-label="Passes of the space station"] button');
  await passes.first().waitFor({ timeout: 60_000 });
  assert.deepEqual(asked, ['manifest.json', STATION_FILE], 'each is asked for once, for the sky and for the card');
  const card = await page.locator('#target').innerText();
  console.log(card);
  assert.match(card, /about −?\d\.\d ± 1 mag, an estimate/, 'its brightness is called an estimate, with its spread');
  assert.match(card, /our estimate and no forecast/);
  assert.match(card, /ESO, programme 60\.A-9300/);
  assert.doesNotMatch(card, /Brightness now/, 'nobody sees it through the Earth');
  // Each part of the card has a place of its own: no style of the other pages lifts the list out of it.
  const [name, button, words] = await Promise.all(
    [page.locator('#target h2'), passes.first(), page.locator('#target .kind')].map((part) => part.boundingBox()),
  );
  assert.ok(button!.y > words!.y + words!.height && words!.y >= name!.y + name!.height, 'the passes lie over the name');
  await settle(page);
  await page.screenshot({ path: out + 'station-before.png' });
  // Its path is over the sky only while the button of the card is pressed.
  const painted = async () => {
    await drawAgain(page);
    await settle(page);
    return page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>('#labels')!,
        { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      let count = 0;
      for (let i = 3; i < data.length; i += 4) count += Number(data[i]! > 0);
      return count;
    });
  };
  const trace = page.locator('#target').getByRole('button', { name: 'Path over the sky' }),
    bare = await painted();
  assert.equal(await trace.getAttribute('aria-pressed'), 'false');
  await trace.click();
  assert.equal(await trace.getAttribute('aria-pressed'), 'true');
  const drawn = await painted();
  await page.screenshot({ path: out + 'station-path.png' });
  console.log({ bare, drawn });
  // A line of two pixels and more through a view that is 900 wide.
  assert.ok(drawn > bare + 1000, `the path: ${bare} pixels of names, ${drawn} with it`);
  await passes.last().scrollIntoViewIfNeeded();
  await page.screenshot({ path: out + 'station-passes.png' });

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
  assert.match(now, /In sight from/, 'what is going on is not the next');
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
  await here.addInitScript((now) => void (Date.now = () => now), high);
  const at = (utcMs: number) =>
    here.evaluate((utcMs) => void ((window as unknown as Scope).stellune.state.utcMs = utcMs), utcMs);
  await openSky(here, url + '?t=2026-12-29T09:00:00Z&lat=43.6532&lon=-79.3832&h=76&fov=60&rate=0');
  await here.waitForFunction(() => (window as unknown as Scope).stellune.sky);
  await settle(here);
  await here.waitForFunction(() => !(window as unknown as Scope).stellune.sky.station);
  await at(high);
  await here.waitForFunction(() => (window as unknown as Scope).stellune.sky.station);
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
  // Nobody looks at these skies: a software GPU takes seconds for each.
  await here.evaluate(() => skipFrames(true));
  await at(high + 3_600_000);
  await here.waitForFunction(() => !(window as unknown as Scope).stellune.sky.station);
  await at(high);
  await here.waitForFunction(() => (window as unknown as Scope).stellune.sky.station);
  assert.deepEqual(outside, [], 'nobody outside the site is asked');
  // Chosen, it has its card from what is there already.
  await here.keyboard.press('/');
  await here.locator('dialog input').fill('ISS');
  await here.keyboard.press('Enter');
  await here.locator('nav[aria-label="Passes of the space station"] button').first().waitFor({ timeout: 60_000 });
  assert.equal(near.length, 1, 'its days are fetched once');
  await drawAgain(here);
  await here.screenshot({ path: out + 'station-unasked-chosen.png' });
  // Let go, it leaves nothing behind: the same place in the sky, and no path.
  const place = (await station(here))!.direction;
  await here.evaluate(() => skipFrames(true));
  await here.getByRole('button', { name: 'Stop tracking' }).click();
  await here.locator('#target').waitFor({ state: 'hidden' });
  for (const t of [high + 1000, high]) {
    await at(t);
    await here.waitForFunction((t) => (window as unknown as Scope).stellune.sky.instant.utcMs === t, t);
  }
  assert.deepEqual((await station(here))!.direction, place);
  await unasked.close();

  // ---------------------------------------------------------------- a day of the past, and no search for it
  // The reader opens the planetarium a month later and turns the time back to what they saw.
  const past = await browser.newContext({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 }),
    archive = await playStation(past),
    then = await past.newPage();
  then.on('pageerror', (error) => errors.push(error.message));
  await then.addInitScript((now) => void (Date.now = () => now), high + 30 * 86_400_000);
  await openSky(then, url + '?t=2020-06-01T09:00:00Z&lat=43.6532&lon=-79.3832&h=76&fov=60&rate=0');
  await settle(then);
  assert.deepEqual(archive, [], 'nobody is asked for what the archive cannot have');
  await then.evaluate((utcMs) => {
    skipFrames(true);
    (window as unknown as Scope).stellune.state.utcMs = utcMs;
  }, high);
  await then.waitForFunction(() => (window as unknown as Scope).stellune.sky.station);
  assert.deepEqual(archive, ['manifest.json', STATION_FILE]);
  const away = (await station(then))!.direction.map((x, i) => x - place[i]!);
  // The file of the site is rounded to a metre, and the station is 400 km away.
  assert.ok(Math.hypot(...away) < 2e-5, `the same place as from the file of the site: ${Math.hypot(...away)} rad off`);
  await past.close();

  // Nothing comes of a file that is not there, nor of an archive that does not answer.
  const without = await browser.newContext({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 });
  await without.route('**/data/station.bin', (route) => route.fulfill({ status: 404 }));
  await without.route(
    (to) => to.hostname === 'raw.githubusercontent.com',
    (route) => route.abort(),
  );
  const plain = await without.newPage();
  plain.on('pageerror', (error) => errors.push(error.message));
  await plain.addInitScript((now) => void (Date.now = () => now), high);
  await openSky(plain, url + '?t=2026-12-29T11:08:00Z&lat=43.6532&lon=-79.3832&h=76&fov=60&rate=0');
  await settle(plain);
  assert.equal(await station(plain), undefined);
  assert.equal(await plain.evaluate(() => document.body.dataset.error), undefined);
  assert.deepEqual(errors, []);
  console.log('It is in the sky unasked while it is up, and only then, whatever was done before.');
} finally {
  await browser.close();
  await server.close();
}
