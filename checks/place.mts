// The reader's own place: nothing outside the site is asked before a button is pressed, the exact position goes nowhere,
// the model gets the measured height and air, and all of it is there at the next visit until it is forgotten. The
// services are played by this file: no check depends on the weather.
import assert from 'node:assert/strict';
import type { BrowserContext, BrowserContextOptions, Page } from 'playwright-core';
import { unpack } from '../src/app/state/compact.ts';
import type { state } from '../src/app/state/settings.ts';
import { launchChrome, openSky, startServer, wakeNav } from './browser.mts';

type Scope = { stellune: { state: typeof state } };
const EXACT = { latitude: 48.12345, longitude: 24.56789 };
const { server, url } = await startServer(5248);
const browser = await launchChrome();

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const all = (value: number) => Object.fromEntries(MONTHS.map((month) => [month, value]));
function answer(at: URL): unknown {
  const from = Math.floor(Date.now() / 86_400_000 - 2) * 86_400,
    time = Array.from({ length: 168 }, (_, i) => from + 3600 * i);
  const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10).replaceAll('-', '');
  if (at.pathname === '/v1/elevation') return { elevation: [612] };
  if (at.pathname === '/v1/forecast')
    return { hourly: { time, temperature_2m: time.map(() => 11.15), surface_pressure: time.map(() => 930) } };
  if (at.pathname === '/v1/air-quality') return { hourly: { time, aerosol_optical_depth: time.map(() => 0.2) } };
  if (at.pathname === '/v1/search')
    return {
      results: [
        {
          name: 'Quito',
          latitude: -0.22985,
          longitude: -78.52495,
          elevation: 2854,
          admin1: 'Pichincha',
          country: 'Ecuador',
        },
      ],
    };
  if (at.pathname.includes('/daily/')) return { properties: { parameter: { TO3: { [day]: 274.81 } } } };
  return {
    geometry: { coordinates: [24.6, 48.1, 420] },
    properties: { parameter: { AOD_55: all(0.2), PS: all(96), T2M: all(9), TO3: all(330) } },
  };
}

/** A visitor. `asked`: every request that left the site. `services`: whether they answer, and what they wait for. */
async function visitor(options: BrowserContextOptions, down = false) {
  const services: { down: boolean; after?: Promise<unknown> } = { down };
  const context = await browser.newContext({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1, ...options });
  const asked: string[] = [];
  await context.route(
    (at) => !['localhost', '127.0.0.1'].includes(at.hostname),
    async (route) => {
      const request = route.request();
      asked.push(request.url() + ' ' + JSON.stringify(await request.allHeaders()));
      await services.after;
      if (services.down) return route.abort();
      return route.fulfill({ json: answer(new URL(request.url())), headers: { 'Access-Control-Allow-Origin': '*' } });
    },
  );
  return { context, asked, services };
}
async function open(context: BrowserContext) {
  const page = await context.newPage();
  await openSky(page, url, { draw: false });
  return page;
}
const place = (page: Page) =>
  page.evaluate(() => {
    const { site, atmosphere } = (window as unknown as Scope).stellune.state.place;
    return { ...site, ozone: atmosphere.ozone, pressure: atmosphere.pressure, aerosolDepth: atmosphere.aerosolDepth };
  });
const named = (page: Page, name: string) =>
  page.waitForFunction((name) => document.querySelector('#place-name')!.textContent === name, name);
/** The bar with the button may have left the sky by now: a hand that comes for it brings it back. */
const settings = async (page: Page) => {
  await wakeNav(page);
  await page.locator('#collapse').click();
};
/** All that the device holds of the place, and the addresses of the answers it keeps. */
const kept = (page: Page) =>
  page.evaluate(async () => {
    const cache = await caches.open('stellune.services');
    return [JSON.stringify({ ...localStorage }), location.href, ...(await cache.keys()).map((r) => r.url)].join('\n');
  });

try {
  const { context, asked, services } = await visitor({ geolocation: EXACT, permissions: ['geolocation'] });
  const page = await open(context);
  await settings(page);
  assert.equal((await place(page)).latitude, 50.4501);
  assert.deepEqual(asked, [], 'nobody is asked before a button is pressed');

  await page.locator('#locate').click();
  await named(page, 'My location');
  const here = await place(page);
  assert.equal(here.latitude, 48.12);
  assert.equal(here.longitude, 24.57);
  assert.equal(here.height, 612);
  assert.equal(here.ozone, 275);
  // 930 hPa at 612 m is about 1000 at sea level.
  assert.ok(here.pressure > 99_000 && here.pressure < 101_500, `${here.pressure} Pa`);
  assert.ok(here.aerosolDepth > 0.2 && here.aerosolDepth < 0.3, `aerosol ${here.aerosolDepth}`);
  await page.waitForFunction(() =>
    document.querySelector('#air-note')!.textContent!.startsWith('At this hour: 930 hPa'),
  );
  assert.equal(asked.length, 5);
  for (const one of asked) {
    assert.doesNotMatch(one, /48\.123|24\.567/, 'the exact position stays here');
    assert.doesNotMatch(one, /"(referer|cookie)"/, 'nor is the page named');
  }
  const held = await kept(page);
  assert.doesNotMatch(held, /48\.123|24\.567/);
  // The answers of the air, asked for with the area. The one asked for with the place itself is not kept.
  assert.equal(held.match(/^https:.*latitude=48\.1&/gm)?.length, 4);
  assert.doesNotMatch(held, /elevation\?/);
  const link = await page.evaluate(async () => {
    const path = '/src/app/state/link.ts';
    const { sceneAddress, sceneQuery } = (await import(path)) as typeof import('../src/app/state/link.ts');
    return { address: sceneAddress(), says: sceneQuery().toString() };
  });
  const { search } = new URL(link.address);
  assert.match(search, /^\?s=[\w-]{25,60}$/, 'a shared link is short');
  assert.deepEqual(
    Object.fromEntries(unpack(new URLSearchParams(search))),
    Object.fromEntries(new URLSearchParams(link.says)),
  );
  assert.match(link.says, /lat=48\.1&lon=24\.6&/, 'a shared link names the area');
  await page.close();

  asked.length = 0;
  let again = await open(context);
  assert.deepEqual(await place(again), here, 'the next visit begins there, in the same air');
  await settings(again);
  await named(again, 'My location');

  await again.waitForFunction(() =>
    document.querySelector('#air-note')!.textContent!.startsWith('At this hour: 930 hPa'),
  );
  assert.deepEqual(asked, [], 'within the hour the device answers itself');

  // A hand on the air takes it over.
  await again.locator('#ozone').evaluate((slider: HTMLInputElement) => {
    slider.value = '400';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  assert.equal(await again.locator('#live-air').isChecked(), false);
  assert.equal((await place(again)).ozone, 400);

  await again.locator('#place-search').fill('Quito');
  await again.locator('#place-search').press('Enter');
  await again.locator('#places-found button').click();
  await named(again, 'Quito');
  assert.equal((await place(again)).height, 2854);

  // The services fail when their answers are two hours old: those are used, and it is said. Back in the network, they are
  // asked again.
  const note = (starts: string, ends: RegExp) =>
    again.waitForFunction(
      ([starts, ends]) => {
        const text = document.querySelector('#air-note')!.textContent!;
        return text.startsWith(starts!) && new RegExp(ends!).test(text);
      },
      [starts, ends.source],
    );
  await note('At this hour: 930 hPa', /\)\.$/);
  await again.evaluate(async () => {
    const cache = await caches.open('stellune.services');
    for (const request of await cache.keys()) {
      const kept = (await cache.match(request))!;
      const at = String(Number(kept.headers.get('X-At')) - 2 * 3_600_000);
      await cache.put(request, new Response(await kept.text(), { headers: { 'X-At': at } }));
    }
  });
  services.down = true;
  await again.close();
  again = await open(context);
  await note('At this hour: 930 hPa', /The services do not answer now\. This is from .* UTC\.$/);
  services.down = false;
  asked.length = 0;
  await again.evaluate(() => dispatchEvent(new Event('online')));
  await note('At this hour: 930 hPa', /\)\.$/);
  assert.equal(asked.length, 2, 'only what is no longer fresh is asked for');
  await settings(again);

  // Another tab with the same place forgets it with this one.
  const other = await open(context);
  await settings(other);
  await named(other, 'Quito');
  // This one is on its way to the next place, and the sky of this place is kept.
  let answers = () => {};
  services.after = new Promise<void>((resolve) => (answers = resolve));
  await again.locator('#place-search').fill('Somewhere');
  await again.locator('#place-search').press('Enter');
  await again.evaluate(async () => void (await (await caches.open('stellune.air')).put('/air/1', new Response('1'))));
  await again.locator('#forget').click();
  answers();
  await other.waitForFunction(() => document.querySelector<HTMLButtonElement>('#forget')!.hidden);
  assert.equal(await other.locator('#live-air').isChecked(), false);
  for (const tab of [again, other]) assert.doesNotMatch(await kept(tab), /Quito|api\./);
  assert.equal(await again.evaluate(async () => (await (await caches.open('stellune.air')).keys()).length), 0);
  assert.equal(await again.locator('#places-found button').count(), 0, 'what was under way does not come');
  await other.close();
  await again.close();
  asked.length = 0;
  const forgotten = await open(context);
  assert.equal((await place(forgotten)).latitude, 50.4501);
  assert.deepEqual(asked, [], 'and is forgotten');
  await context.close();

  // The reader refuses, and then the services do.
  const shy = await visitor({ permissions: [] });
  const refused = await open(shy.context);
  await settings(refused);
  await refused.locator('#locate').click();
  await refused.waitForFunction(() =>
    /may not tell|does not know/.test(document.querySelector('#place-note')!.textContent!),
  );
  assert.deepEqual(shy.asked, []);
  await shy.context.close();

  const alone = await visitor({ geolocation: EXACT, permissions: ['geolocation'] }, true);
  const offline = await open(alone.context);
  await settings(offline);
  await offline.locator('#locate').click();
  await named(offline, 'My location');
  assert.equal((await place(offline)).latitude, 48.12);
  assert.match((await offline.locator('#place-note').textContent())!, /could not be read/);
  await alone.context.close();
  console.log('The place of the reader: asked for by a button, rounded at once, with its own height and air');
} finally {
  await browser.close();
  await server.close();
}
