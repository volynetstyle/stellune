// What goes wrong on the way stays where it went wrong: answers that come late, out of order or not at all. Every frame
// drawn meanwhile is recorded, and each has to be of one state, whole.
//   node --experimental-strip-types checks/faults.mts
// The place: the observation, the air, its refraction and the horizon are those of one place in every frame.
import assert from 'node:assert/strict';
import type { Route } from 'playwright-core';
import type { Place } from '../src/render/state.ts';
import type { RenderState } from '../src/render/frame.ts';
import { benign, launchChrome, startServer } from './browser.mts';

interface Drawn {
  utcMs: number;
  /** The site of the sky that was drawn. */
  latitude: number;
  /** The renderer's air: the version of its tables, the horizon of its refraction and the one the frame used. */
  air: number;
  refraction: number;
  horizonSin: number;
}
interface Scope {
  stellune: { renderer: RenderState; state: { place: Place; utcMs: number } };
  drawn: Drawn[];
  /** The answers of the workers that compute a place, kept back while `hold` is set, in the order of the requests. With
   *  `fail` each is an error. */
  workers: { hold: boolean; held: (() => void)[]; fail: boolean };
}
const A = { latitude: 50.4501, longitude: 30.5234, height: 179 },
  B = { latitude: -24.6272, longitude: -70.4042, height: 2635 },
  C = { latitude: 28.3006, longitude: -16.5106, height: 2390 };

const { server, url } = await startServer(5211);
const browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 200 }, deviceScaleFactor: 1 });
  const errors: string[] = [],
    landscapes: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text()) && !m.text().includes('ERR_FAILED')) errors.push(m.text());
  });
  // Only which landscape is asked for matters here, and when.
  await page.route('**/data/landscapes/*.json', (route) => {
    landscapes.push(route.request().url().split('/').at(-1)!);
    return route.abort();
  });
  let chunk: Route | undefined;
  await page.route('**/de440s-2030.seph*', (route) => void (chunk = route));
  await page.addInitScript(() => {
    const scope = window as unknown as Scope,
      workers = (scope.workers = { hold: false, held: [] as (() => void)[], fail: false });
    window.Worker = class extends Worker {
      constructor(address: string | URL, options?: WorkerOptions) {
        super(address, options);
        if (options?.name !== 'place') return;
        Object.defineProperty(this, 'onmessage', {
          set: (answer: (e: MessageEvent) => void) =>
            this.addEventListener('message', (reply) => {
              const e = workers.fail ? new MessageEvent('message', { data: { error: 'no worker' } }) : reply;
              if (workers.hold) workers.held.push(() => answer(e));
              else answer(e);
            }),
        });
      }
    };
  });
  await page.goto(`${url}?t=2026-08-12T21:30:00Z&rate=0&az=180&el=30&fov=60&labels=0&milkyway=0`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
    timeout: 180_000,
  });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined, errors.join('\n'));

  await page.evaluate(() => {
    const scope = window as unknown as Scope,
      { renderer } = scope.stellune,
      draw = renderer.render;
    scope.drawn = [];
    renderer.render = function (...args) {
      draw.apply(renderer, args);
      scope.drawn.push({
        utcMs: args[0].instant.utcMs,
        latitude: args[0].site.latitude,
        air: renderer.atmosphere.version,
        refraction: renderer.refractionTable!.horizonApparent,
        horizonSin: renderer.frame.horizonSin,
      });
    };
  });
  /** The horizon of a place by the model itself, without the app. */
  const horizon = (site: typeof A) =>
    page.evaluate(async (s) => {
      const path = '/src/physics/place.ts';
      const { placePhysics } = (await import(path)) as typeof import('../src/physics/place.ts');
      const { eyeHeight, atmosphere } = (window as unknown as Scope).stellune.state.place;
      return placePhysics(s, eyeHeight, atmosphere).horizonApparent;
    }, site);
  const horizons = new Map<number, number>();
  for (const site of [A, B, C]) horizons.set(site.latitude, await horizon(site));
  assert.equal(new Set(horizons.values()).size, 3, 'The places must differ in their horizons');

  const hold = (on: boolean) => page.evaluate((h) => ((window as unknown as Scope).workers.hold = h), on);
  const ask = (site: typeof A) =>
    page.evaluate((s) => ((window as unknown as Scope).stellune.state.place.site = s), { ...site });
  const held = (n: number) =>
    page.waitForFunction((k) => (window as unknown as Scope).workers.held.length >= k, n, { timeout: 30_000 });
  const answer = (i: number) => page.evaluate((k) => (window as unknown as Scope).workers.held[k]!(), i);
  /** Frames drawn from here on, until there are `n` more. */
  const frames = async (n = 4) => {
    const from = await page.evaluate(() => (window as unknown as Scope).drawn.length);
    await page.waitForFunction((k) => (window as unknown as Scope).drawn.length >= k, from + n, { timeout: 60_000 });
  };
  const until = (site: typeof A) =>
    page.waitForFunction((l) => (window as unknown as Scope).drawn.at(-1)?.latitude === l, site.latitude, {
      timeout: 60_000,
    });
  /** Takes the record. Every frame is of one place, and the places follow each other as given. */
  const record = async (name: string, ...places: (typeof A)[]) => {
    const drawn = await page.evaluate(() => {
      const scope = window as unknown as Scope;
      scope.workers.held.length = 0;
      return scope.drawn.splice(0);
    });
    const airs = new Map<number, number>();
    for (const f of drawn) {
      const expected = horizons.get(f.latitude)!,
        of = `${name}: the sky of latitude ${f.latitude}`;
      assert.equal(f.refraction, expected, of + ' under the air of another place');
      assert.equal(f.horizonSin, Math.sin(expected), of + ' over the horizon of another place');
      assert.equal(airs.get(f.latitude) ?? f.air, f.air, of + ' in two airs');
      airs.set(f.latitude, f.air);
    }
    const order = drawn.map((f) => f.latitude).filter((l, i, all) => l !== all[i - 1]);
    assert.deepEqual(
      order,
      places.map((p) => p.latitude),
      name + ': the places drawn',
    );
    console.log(`${name}: ${drawn.length} frames, each of one place`);
    return drawn;
  };

  // ---------------------------------------------------------------- the air of a place takes its time
  const asked = landscapes.length;
  await hold(true);
  await frames();
  await ask(B);
  await held(1);
  await frames();
  const early = landscapes.length - asked;
  await answer(0);
  await until(B);
  await frames();
  await record('a late answer', A, B);
  assert.equal(early, 0, 'The ground of a place was asked for before its sky');

  // ---------------------------------------------------------------- answers out of order
  await ask(A);
  await held(1);
  await ask(C);
  await held(2);
  await answer(1);
  await until(C);
  await answer(0);
  await frames();
  await record('answers out of order', B, C);

  // ---------------------------------------------------------------- the place is ready, the ephemeris is not
  const later = Date.parse('2035-03-01T00:00:00Z');
  await page.evaluate((t) => ((window as unknown as Scope).stellune.state.utcMs = t), later);
  await ask(B);
  await held(1);
  await answer(0);
  await frames();
  assert.ok(chunk, 'The chunk of 2035 was not asked for');
  await chunk.continue();
  await until(B);
  await frames();
  const both = await record('a place before its ephemeris', C, B);
  for (const f of both) assert.equal(f.utcMs === later, f.latitude === B.latitude, 'The time came without the place');

  // ---------------------------------------------------------------- the worker fails, the page computes the same
  const askBroken = (site: typeof A) =>
    page.evaluate(
      (s) => {
        const { place } = (window as unknown as Scope).stellune.state;
        place.atmosphere = { ...place.atmosphere, aerosolDepth: NaN };
        place.site = s;
      },
      { ...site },
    );
  const asksFor = () =>
    page.evaluate(() => {
      const { site, atmosphere } = (window as unknown as Scope).stellune.state.place;
      return { latitude: site.latitude, aerosolDepth: atmosphere.aerosolDepth };
    });
  /** Whether the page says that a place has failed. The grounds that are kept from it here have a message of their own. */
  const failed = () => page.evaluate(() => document.getElementById('status')!.textContent!.includes('this place'));
  const clear = (await asksFor()).aerosolDepth;
  await hold(false);
  await page.evaluate(() => ((window as unknown as Scope).workers.fail = true));
  await frames();
  await ask(C);
  await until(C);
  await frames();
  await record('a failed worker', B, C);
  assert.ok(!(await failed()));

  // ---------------------------------------------------------------- the air of a place cannot be computed
  await frames();
  await askBroken(A);
  // One of the two: it is said to have failed, or it is drawn all the same.
  await page.waitForFunction(
    (l) =>
      document.getElementById('status')!.textContent!.includes('this place') ||
      (window as unknown as Scope).drawn.some((f) => f.latitude === l),
    A.latitude,
    { timeout: 60_000 },
  );
  await frames();
  await record('a failed place', C);
  assert.ok(await failed(), 'The page does not say that the place has failed');
  assert.deepEqual(await asksFor(), { latitude: C.latitude, aerosolDepth: clear }, 'The panel shows another place');
  await ask(A);
  await until(A);
  await frames();
  await record('the same place again', C, A);
  assert.ok(!(await failed()), 'The failure is over');

  // ---------------------------------------------------------------- a failure that nobody waits for
  await page.evaluate(() => ((window as unknown as Scope).workers.fail = false));
  await hold(true);
  await askBroken(B);
  await held(1);
  await page.evaluate(
    (s) => {
      const { place } = (window as unknown as Scope).stellune.state;
      place.atmosphere = { ...place.atmosphere, aerosolDepth: s.clear };
      place.site = s.site;
    },
    { site: { ...C }, clear },
  );
  await held(2);
  await answer(0);
  await frames();
  assert.equal((await asksFor()).latitude, C.latitude);
  await answer(1);
  await until(C);
  await frames();
  await record('a late failure', A, C);
  assert.ok(!(await failed()));

  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
