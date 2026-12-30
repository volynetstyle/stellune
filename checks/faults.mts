// What goes wrong on the way stays where it went wrong: answers that come late, out of order or not at all. Every frame
// drawn meanwhile is recorded, and each has to be of one state, whole.
//   node --experimental-strip-types checks/faults.mts [frame|place|tables] [--shard=1/2]
// --shard splits the ways of the frame and the faults of the tables.
// The frame: one that does not reach the GPU has done nothing, and the next makes up for all of it.
// The tables of a place: each write and the submission that make them can fail, and the old place has to keep its own.
// The place: the observation, the air, its refraction and the horizon are those of one place in every frame.
import assert from 'node:assert/strict';
import type { Route } from 'playwright-core';
import type { Sky } from '../src/astro/sky.ts';
import type { View } from '../src/render/projection.ts';
import type { Options, Place } from '../src/render/state.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import { benign, launchChrome, openSky, startServer } from './browser.mts';
import { named, shard } from './shard.ts';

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
  stellune: {
    renderer: RenderState & Inspected;
    state: { place: Place; utcMs: number };
    show(query: string): Promise<void>;
  };
  drawn: Drawn[];
  /** The next command buffer of this label is lost: finish() throws, or the GPU refuses what it returns.
   *  The same for a write to a buffer or a texture of this label, and for the submission of an encoder's commands
   *  (`submit` and its label). Or the frame ends by an exception before its first command, or where it writes the
   *  bodies. `air`:
   *  not under this version of it, but the first after. */
  fault?: { label: string; how: How; air?: number };
  /** The answers of the workers that compute a place, kept back while `hold` is set, in the order of the requests. With
   *  `fail` each is an error. */
  workers: { hold: boolean; held: (() => void)[]; fail: boolean };
}
type How = 'throws' | 'is refused' | 'does not begin' | 'breaks off';
const only = named[0];
/** For another place to be drawn. On a slow runner SwiftShader takes a minute for its tables. */
const ARRIVAL = 180_000;
const A = { latitude: 50.4501, longitude: 30.5234, height: 179 },
  B = { latitude: -24.6272, longitude: -70.4042, height: 2635 },
  C = { latitude: 28.3006, longitude: -16.5106, height: 2390 };

/** What the page's console said of errors, those of the injected faults too. */
const said: string[] = [];
const { server, url } = await startServer(5211);
const browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 200 }, deviceScaleFactor: 1 });
  const errors: string[] = [],
    landscapes: string[] = [];
  /** The errors of the faults made here. */
  let injected = 0,
    injecting = false;
  page.on('pageerror', (e) => (injecting ? injected++ : errors.push(e.message)));
  page.on('console', (m) => {
    if (m.type() === 'error') said.push(m.text());
    if (m.type() === 'error' && !benign(m.text()) && !m.text().includes('ERR_FAILED'))
      if (injecting) injected++;
      else errors.push(m.text());
  });
  // Only which landscape is asked for matters here, and when.
  await page.route('**/data/landscapes/*.json', (route) => {
    landscapes.push(route.request().url().split('/').at(-1)!);
    return route.abort();
  });
  // A page that opens itself again has lost its device (src/app/runtime/recover.ts).
  page.on('framenavigated', (frame) => console.log('opened', frame.url()));
  let chunk: Route | undefined;
  await page.route('**/de440s-2030.seph*', (route) => void (chunk = route));
  await page.addInitScript(() => {
    const scope = window as unknown as Scope,
      { finish } = GPUCommandEncoder.prototype,
      { createCommandEncoder } = GPUDevice.prototype,
      { writeBuffer, writeTexture, submit } = GPUQueue.prototype,
      labels = new WeakMap<GPUCommandBuffer, string>();
    /** Does something that the GPU refuses, without an exception: a write where none is allowed. */
    const refuseWrite = (queue: GPUQueue) => {
      const none = scope.stellune.renderer.device.createBuffer({ size: 4, usage: GPUBufferUsage.VERTEX });
      return writeBuffer.call(queue, none, 0, new Uint32Array(1)); // not a destination of copies
    };
    /** Takes the fault that is due here. */
    const due = (label: string, ...hows: How[]) => {
      const { fault } = scope;
      if (!fault || fault.label !== label || !hows.includes(fault.how)) return undefined;
      if (fault.air === scope.stellune.renderer.atmosphere.version) return undefined;
      scope.fault = undefined;
      return fault.how;
    };
    GPUCommandEncoder.prototype.finish = function (descriptor) {
      const how = due(this.label, 'throws', 'is refused');
      if (how === 'throws') throw new Error('injected');
      if (how) this.popDebugGroup(); // of none: the encoder is invalid from here on, without an exception
      const commands = finish.call(this, descriptor);
      labels.set(commands, this.label);
      return commands;
    };
    GPUDevice.prototype.createCommandEncoder = function (descriptor) {
      if (due(descriptor?.label ?? '', 'does not begin')) throw new Error('injected');
      return createCommandEncoder.call(this, descriptor);
    };
    GPUQueue.prototype.writeBuffer = function (buffer, ...rest: unknown[]) {
      if (buffer.label === 'bodies' && due('frame', 'breaks off')) throw new Error('injected');
      const how = due('write ' + buffer.label, 'throws', 'is refused');
      if (how === 'throws') throw new Error('injected');
      if (how) return refuseWrite(this);
      return Reflect.apply(writeBuffer, this, [buffer, ...rest]) as undefined;
    };
    GPUQueue.prototype.writeTexture = function (to, ...rest) {
      const how = due('write ' + to.texture.label, 'throws', 'is refused');
      if (how === 'throws') throw new Error('injected');
      if (how) return refuseWrite(this);
      return writeTexture.call(this, to, ...rest);
    };
    GPUQueue.prototype.submit = function (commands) {
      const all = [...commands],
        how = all.map((c) => due('submit ' + labels.get(c), 'throws', 'is refused')).find(Boolean);
      if (how === 'throws') throw new Error('injected');
      if (how) return refuseWrite(this);
      return submit.call(this, all);
    };
    const workers = (scope.workers = { hold: false, held: [] as (() => void)[], fail: false });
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
  await openSky(page, `${url}?t=2026-08-12T21:30:00Z&rate=0&az=180&el=30&fov=60&labels=0&milkyway=0`);

  await page.evaluate(() => {
    const scope = window as unknown as Scope,
      { renderer } = scope.stellune,
      draw = renderer.render;
    scope.drawn = [];
    renderer.render = function (...args) {
      // Neither the eye's time nor the scintillation's: the same sky gives the same picture.
      args[3] = 0;
      args[4] = 100;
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
      timeout: ARRIVAL,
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

  // ================================================================ the frame
  const NIGHT = 't=2026-08-12T22:00:00Z&az=180&el=30&fov=60&labels=0&milkyway=0',
    DAY = 't=2026-08-13T09:00:00Z&az=150&el=30&fov=60&labels=0&milkyway=0',
    ASIDE = DAY.replace('az=150', 'az=330');
  const show = (scene: string, label?: string, how?: How) =>
    page.evaluate(
      ([q, label, how]) => {
        const scope = window as unknown as Scope;
        if (label) scope.fault = { label, how: how as How };
        return scope.stellune.show(q!);
      },
      [scene, label, how],
    );
  /** Turns the view without a new start of the eye, which would draw all of it again. */
  const turn = (azimuth: number, how?: How) =>
    page.evaluate(
      ([az, how]) => {
        const scope = window as unknown as Scope & { stellune: { state: { view: { azimuth: number } } } };
        if (how) scope.fault = { label: 'frame', how: how as How };
        scope.stellune.state.view.azimuth = ((az as number) * Math.PI) / 180;
      },
      [azimuth, how] as const,
    );
  interface Picture {
    scene: Float32Array;
    mask: Float32Array;
    /** The light of all the points. */
    points: number;
    /** The eye's exposure. */
    exposure: number;
  }
  const picture = (): Promise<Picture> =>
    page.evaluate(async () => {
      const { renderer: r } = (window as unknown as Scope).stellune,
        { width, height } = r.targets!;
      const [eye, scene, mask, points] = await Promise.all([
        r.readAdaptation(),
        r.readScene(0, 0, width, height),
        r.readScene(0, 0, width, height, 'mask'),
        r.readScene(0, 0, width, height, 'points'),
      ]);
      return {
        scene: scene.data.map((v) => v / eye[13]!),
        mask: mask.data,
        points: points.data.reduce((sum, v) => sum + v, 0) / eye[0]!,
        exposure: eye[0]!,
      };
    });
  /** The largest difference of a texel, as a part of the brightest. */
  const apart = (a: Float32Array, b: Float32Array) => {
    let most = 0,
      peak = 1e-30;
    for (let i = 0; i < a.length; i++) {
      most = Math.max(most, Math.abs(a[i]! - b[i]!));
      peak = Math.max(peak, Math.abs(b[i]!));
    }
    return most / peak;
  };
  const wrong: string[] = [];
  const same = (name: string, got: Picture, expected: Picture, control = false) => {
    const scene = apart(got.scene, expected.scene),
      mask = apart(got.mask, expected.mask),
      points = Math.abs(got.points - expected.points) / Math.max(expected.points, 1e-30),
      exposure = Math.abs(got.exposure / expected.exposure - 1);
    const [a, b, c, d] = [scene, mask, points, exposure].map((v) => v.toExponential(1));
    console.log(`${name}: scene ${a}, mask ${b}, points ${c}, exposure ${d}`);
    // Half floats under another exposure, and points added in another order.
    if (scene < 2e-3 && mask === 0 && points < 5e-3 && exposure < 1e-3) return true;
    if (!control) wrong.push(name + ': another picture');
    return false;
  };
  const lose = async (what: () => Promise<unknown>) => {
    injecting = true;
    injected = 0;
    await what();
    await frames(6);
    injecting = false;
    assert.ok(injected > 0, 'The fault was not made');
  };

  const frameFaults = async () => {
    const day = async (how?: How) => {
      await show(NIGHT);
      if (how) await lose(() => show(DAY, 'frame', how));
      else await show(DAY);
      await frames(6);
      return picture();
    };
    const night = async (how?: How) => {
      await show(DAY);
      if (how) await lose(() => show(NIGHT, 'frame', how));
      else await show(NIGHT);
      await frames(6);
      return picture();
    };
    const aside = async (how?: How) => {
      await show(ASIDE); // daylight in the tiles that the turn uncovers
      await show(NIGHT);
      if (how) await lose(() => turn(330, how));
      else await turn(330);
      await frames(6);
      return picture();
    };
    const move = async (how?: How) => {
      await show(NIGHT.replace('12T22', '13T02')); // dawn here, night there
      const arrive = async () => {
        await page.evaluate(
          ([site, how]) => {
            const scope = window as unknown as Scope,
              { renderer, state } = scope.stellune;
            if (how) scope.fault = { label: 'frame', how: how as How, air: renderer.atmosphere.version };
            state.place.site = site as Place['site'];
          },
          [{ ...B }, how] as const,
        );
        await until(B);
      };
      if (how) await lose(arrive);
      else await arrive();
      await frames(6);
      const seen = await picture();
      await ask(A);
      await until(A);
      return seen;
    };
    const ways = { 'into the day': day, 'into the night': night, 'a turn': aside, 'another place': move };
    type Way = keyof typeof ways;
    const faults: Record<Way, How[]> = {
      'into the day': ['throws', 'is refused'],
      'into the night': ['throws', 'is refused', 'breaks off'],
      'a turn': ['throws', 'is refused', 'does not begin'],
      'another place': ['throws', 'is refused'],
    };
    // Each part of what a lost frame takes back is needed: without it one of the pictures is another.
    const shows: [part: string, name: Way, how: How][] = [
      ['dirty', 'into the night', 'throws'],
      ['before', 'a turn', 'does not begin'],
      ['stars', 'into the night', 'breaks off'],
      ['scene', 'another place', 'throws'],
      ['eye', 'another place', 'throws'],
    ];
    const without = (part: string) =>
      page.evaluate((part) => {
        interface Parts {
          dirty: number;
          before: { horizonSin: number };
          display: { resetAdaptation: boolean };
          forget?: () => void;
        }
        const r = (window as unknown as { stellune: { renderer: Parts & Record<string, { forget: () => void }> } })
            .stellune.renderer,
          { forget } = r;
        r.forget = () => {
          const { dirty, before, display } = r,
            { horizonSin } = before,
            { resetAdaptation } = display;
          const kept = part === 'stars' || part === 'scene' ? r[part] : undefined;
          if (kept) kept.forget = () => {};
          forget!.call(r);
          if (kept) delete (kept as { forget?: unknown }).forget;
          if (part === 'dirty') r.dirty = dirty;
          if (part === 'before') before.horizonSin = horizonSin;
          if (part === 'eye') display.resetAdaptation = resetAdaptation;
        };
      }, part);
    for (const name of shard(Object.keys(ways) as Way[])) {
      const way = ways[name],
        expected = await way();
      assert.ok(expected.scene.some((v) => v > 0) && expected.mask.some((v) => v === 1));
      assert.ok(way === day || expected.points > 0);
      same(name + ', twice', await way(), expected);
      for (const how of faults[name]) same(`${name}, the frame ${how}`, await way(how), expected);
      for (const [part, , how] of shows.filter(([, of]) => of === name)) {
        await without(part);
        const unseen = same(`  without ${part}, ${name}`, await way(how), expected, true);
        await page.evaluate(() => {
          delete (window as unknown as { stellune: { renderer: { forget?: unknown } } }).stellune.renderer.forget;
        });
        if (unseen) wrong.push(`nothing shows that "${part}" is forgotten`);
      }
    }

    // The grid behind the labels is read once its frame is drawn, and asked for again only then.
    const grids = () =>
      page.evaluate(async () => {
        const { backdrop } = (window as unknown as Scope).stellune.renderer,
          before = backdrop.version;
        for (let i = 0; i < 60 && backdrop.version === before; i++) {
          backdrop.request();
          await new Promise(requestAnimationFrame);
        }
        return backdrop.version - before;
      });
    assert.ok((await grids()) > 0);
    await lose(() =>
      page.evaluate(() => {
        const scope = window as unknown as Scope;
        scope.stellune.renderer.backdrop.request();
        scope.fault = { label: 'frame', how: 'throws' };
      }),
    );
    if (!(await grids())) wrong.push('no grid for the labels after a lost frame');

    assert.deepEqual(wrong, []);
  };

  // ================================================================ the tables of a place
  // They are made on the GPU, in several writes and submissions. Whichever of them fails, the old place keeps its
  // own tables to the last texel, and the new one can be asked for again.
  const tableFaults = async () => {
    const faults = ['throws', 'is refused'] as const,
      steps = [
        'atmosphere lookups, first',
        'write atmosphere',
        'write aerosol phase moments',
        'write profile',
        'write refraction',
        'write refraction map',
        'write sunlight',
        'submit atmosphere lookups, first',
        'submit atmosphere lookups, last',
        'write lines of sight',
        'submit skies of the place',
      ];
    /** The picture of where we stand, with the sky of another time drawn in between: nothing is left of earlier frames. */
    const here = async () => {
      await show(NIGHT);
      await show(ASIDE);
      return picture();
    };
    const version = () => page.evaluate(() => (window as unknown as Scope).stellune.renderer.atmosphere.version);
    const before = await here();
    same('the old place, twice', await here(), before);
    await page.evaluate(() => ((window as unknown as Scope).drawn.length = 0));
    await frames(1);
    const cases = steps.flatMap((label) => faults.map((how) => ({ label, how })));
    for (const { label, how } of shard(cases)) {
      const name = `the tables of a place, "${label}" ${how}`,
        air = await version(),
        // The first skies of a place are made with its tables, but not by a check that does not ask for them.
        skies = ['write lines of sight', 'submit skies of the place'].includes(label);
      // They are those around the Sun, so it is up in both places.
      if (skies) await show(DAY.replace('T09', 'T14'));
      await lose(async () => {
        await page.evaluate(
          ([site, label, how, skies]) => {
            const scope = window as unknown as Scope;
            scope.fault = { label, how: how as How };
            globalThis.skiesAhead = skies;
            scope.stellune.state.place.site = site as Place['site'];
          },
          [{ ...B }, label, how, skies] as const,
        );
        await page.waitForFunction(() => !(window as unknown as Scope).fault, null, { timeout: 60_000 });
        await page.evaluate(() => (globalThis.skiesAhead = false));
      });
      // The page says so, or it has taken the place all the same.
      const said = await page
        .waitForFunction(() => document.getElementById('status')!.textContent!.includes('this place'), null, {
          timeout: 15_000,
        })
        .then(
          () => true,
          () => false,
        );
      if (!said) wrong.push(`${name}: the page does not say that the place has failed`);
      if ((await version()) !== air) wrong.push(`${name}: the air has changed`);
      if ((await asksFor()).latitude !== A.latitude) wrong.push(`${name}: the panel shows the other place`);
      // Back to the old place, if it was left: the next fault starts from there.
      const left = await page.evaluate(() => (window as unknown as Scope).drawn.at(-1)!.latitude);
      if (left !== A.latitude) wrong.push(`${name}: the sky of the new place is drawn`);
      same(name, await here(), before);
      await ask(left === A.latitude ? B : A);
      await until(left === A.latitude ? B : A);
      if (left === A.latitude) {
        await ask(A);
        await until(A);
      }
      await frames();
      if (await failed()) wrong.push(`${name}: the message stays`);
      await page.evaluate(() => ((window as unknown as Scope).drawn.length = 0));
      await frames(1);
    }
    same('the old place in the end', await here(), before);

    // The old tables are freed at once. Frames that use them may still be in the GPU's queue, and have to come out whole.
    await page.evaluate(async (site) => {
      const path = '/src/physics/place.ts';
      const { placePhysics } = (await import(path)) as typeof import('../src/physics/place.ts');
      const { renderer, state, sky } = (window as unknown as Scope & { stellune: { sky: Sky } }).stellune,
        { view, options } = state as typeof state & { view: View; options: Options },
        { eyeHeight, atmosphere } = state.place;
      const air = await renderer.preparePlace(
        { site, eyeHeight, atmosphere },
        placePhysics(site, eyeHeight, atmosphere),
      );
      const draw = renderer.render;
      renderer.invalidateSky();
      renderer.readapt();
      for (let i = 0; i < 6; i++) draw.call(renderer, sky, view, options, 0, 100);
      air.commit();
      renderer.render = () => {};
      Object.assign(window, { draw });
    }, B);
    same('frames in the queue when their tables are freed', await picture(), before);
    await page.evaluate(() => {
      const { renderer, state } = (window as unknown as Scope).stellune;
      renderer.setPlace({ ...state.place });
      renderer.render = (window as unknown as { draw: typeof renderer.render }).draw;
    });
    same('and the old place set again', await here(), before);
    assert.deepEqual(wrong, []);
  };

  // ================================================================ the place
  const placeFaults = async () => {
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
    // Once more, both: each worker does one job and ends with it, so an answer has no other request to reach.
    await answer(0);
    await answer(1);
    await frames();
    await record('answers out of order and twice', B, C);

    // ---------------------------------------------------------------- the place is ready, the ephemeris is not
    const later = Date.parse('2035-03-01T00:00:00Z');
    await page.evaluate((t) => ((window as unknown as Scope).stellune.state.utcMs = t), later);
    await ask(B);
    await held(1);
    await answer(0);
    // Until its air is there: the GPU makes it in parts, which takes more than a few frames.
    await page.evaluate(async () => {
      const path = '/src/app/runtime/move.ts';
      const { arriving } = (await import(path)) as typeof import('../src/app/runtime/move.ts');
      while (!arriving()) await new Promise(requestAnimationFrame);
    });
    await frames();
    assert.ok(chunk, 'The chunk of 2035 was not asked for');
    await chunk.continue();
    await until(B);
    await frames();
    const both = await record('a place before its ephemeris', C, B);
    for (const f of both) assert.equal(f.utcMs === later, f.latitude === B.latitude, 'The time came without the place');

    // ---------------------------------------------------------------- the worker fails, the page computes the same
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
  };

  const parts = { frame: frameFaults, tables: tableFaults, place: placeFaults };
  for (const [name, part] of Object.entries(parts)) if (!only || only === name) await part();
  assert.deepEqual(errors, []);
} catch (error) {
  console.error('Errors of the page:', said.slice(-10));
  throw error;
} finally {
  await browser.close();
  await server.close();
}
