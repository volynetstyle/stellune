// What goes its own way over the sky wakes no more than the picture needs (src/app/sky/movers.ts): how many frames a second the
// app draws, and how often in a second it writes all the names and draws the scene again, by where the space station is. These are
// counts at 60 refreshes a second of a clock that the check turns, so they do not depend on the machine. The time of the main
// thread is told beside them and held to nothing.
//   node --experimental-transform-types checks/awake.mts [--build=../base ...]
// Each --build, another checkout, is counted as well and held to nothing: one from before the station has the same views without it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Page } from 'playwright-core';
import { sunElevation } from '../src/app/timeline/daylight.ts';
import { observerFrame, type Site } from '../src/astro/earth.ts';
import { observeStation, type Sky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import type { RenderState } from '../src/render/frame.ts';
import { loadEphemeris } from '../tests/helpers.ts';
import { benign, launchChrome, openSky, root } from './browser.mts';
import { arrange, Builds, pace, type Paced } from './measure.mts';
import { playStation, STATION_WAY } from './station-files.mts';

const NAME = 'International Space Station';
/** Toronto, before the pass of 29 December 2026 that NASA lists for 11:06 UTC. */
const TORONTO = { latitude: 43.6532, longitude: -79.3832, height: 76 },
  FROM = Date.UTC(2026, 11, 29, 10, 50);
const SECOND = 1000,
  MINUTE = 60 * SECOND;
/** Seconds that are counted, and those before them: by day the picture comes to rest after ten (src/app/runtime/stillness.ts). */
const COUNTED = 4,
  BEFORE = { night: 1, day: 12 };

// ---------------------------------------------------------------- the views
interface Scene {
  when: 'night' | 'day';
  /** Whether the station is up, and whether the view is where it is then. */
  up: boolean;
  there?: boolean;
  /** Vertical field, degrees. */
  fov: number;
  chosen?: boolean;
}
const SCENES = {
  'night, under the horizon': { when: 'night', up: false, fov: 60 },
  'night, out of the picture': { when: 'night', up: true, fov: 60 },
  'night, in the picture': { when: 'night', up: true, there: true, fov: 60 },
  'night, in a close picture': { when: 'night', up: true, there: true, fov: 15 },
  'night, the view goes with it': { when: 'night', up: true, there: true, fov: 60, chosen: true },
  'day, under the horizon': { when: 'day', up: false, fov: 60 },
  'day, out of the picture': { when: 'day', up: true, fov: 60 },
  'day, in the picture, too faint': { when: 'day', up: true, there: true, fov: 60 },
} satisfies Record<string, Scene>;
type Name = keyof typeof SCENES;
const scenes = Object.entries(SCENES) as [Name, Scene][];

const ephemeris = loadEphemeris();
await ephemeris.prepare(instant(FROM).tdbSec);
function station(utcMs: number, site: Site) {
  const t = instant(utcMs),
    seen = observeStation(STATION_WAY, ephemeris.chunk(t.tdbSec), observerFrame(site, t), t);
  assert.ok(seen, 'The way of the station is not known then');
  const [east, north, height] = seen.direction;
  return { height, azimuth: Math.atan2(east, north), lit: seen.magnitude !== undefined };
}
/** Where and when it is highest in the next hour and a half, of some places and the times that will do. */
function highest(sites: Site[], will: (utcMs: number, site: Site) => boolean) {
  let best = { utcMs: FROM, site: sites[0]!, height: 0 };
  for (const site of sites)
    for (let utcMs = FROM; utcMs < FROM + 90 * MINUTE; utcMs += 10 * SECOND) {
      const { height } = station(utcMs, site);
      if (height > best.height && will(utcMs, site)) best = { utcMs, site, height };
    }
<<<<<<< HEAD
  assert.ok(best.height > 0.8, 'The station is never high there');
  return best;
}
// No pass goes over Toronto by day then, but one does over the equator.
const EQUATOR = Array.from({ length: 24 }, (_, i) => ({ latitude: 0, longitude: 15 * i - 180, height: 0 }));
=======
  assert.ok(best.height > 0.7, 'The station is never high there');
  return best;
}
// No pass goes over Toronto by day then, but one does over the equator.
const EQUATOR = Array.from({ length: 72 }, (_, i) => ({ latitude: 0, longitude: 5 * i - 180, height: 0 }));
>>>>>>> perf/quiet-station
const PASSES = {
  night: highest([TORONTO], (t, site) => station(t, site).lit),
  day: highest(EQUATOR, (t, site) => sunElevation(t, site) > 30),
};
function viewOf({ when, up, there, fov }: Scene) {
  // Three quarters of an hour later it is over the other side of the Earth.
  const pass = PASSES[when],
    utcMs = pass.utcMs + (up ? 0 : 45 * MINUTE),
    at = station(pass.utcMs + (BEFORE[when] + COUNTED / 2) * SECOND, pass.site);
  assert.equal(station(utcMs, pass.site).height > 0, up);
  return {
    utcMs,
    azimuth: at.azimuth + (there ? 0 : Math.PI),
    elevation: there ? Math.asin(at.height) : Math.PI / 9,
    fov: (fov * Math.PI) / 180,
  };
}

// ---------------------------------------------------------------- the page
interface Scope extends Paced {
  stellune: {
    renderer: RenderState;
    state: { rate: number; utcMs: number; view: { azimuth: number; elevation: number; fov: number } };
    readonly sky: Sky;
    names(): { text: string; box: [number, number, number, number] }[];
  };
  /** What the app has put off by a part of a second, in ms of the clock of `pace`. */
  putOff: Map<number, { left: number; call: () => void }>;
  /** That clock goes on by the refreshes of the check alone. Until then the app waits by the browser's. */
  turned: boolean;
  /** How often the large canvas of the names was cleared, and a small one. */
  cleared: number;
  moved: number;
}
/** Before the page's scripts. */
function count() {
  const w = window as unknown as Scope,
    later = window.setTimeout.bind(window) as unknown as (call: () => void, ms: number) => number,
    forget = window.clearTimeout.bind(window) as unknown as (id?: number) => void,
    { clearRect } = CanvasRenderingContext2D.prototype;
  w.cleared = w.moved = 0;
  w.turned = false;
  w.putOff = new Map();
  CanvasRenderingContext2D.prototype.clearRect = function (...box) {
    if (this.canvas.id === 'labels') w.cleared++;
    else if (this.canvas.className === 'moving-name') w.moved++;
    clearRect.apply(this, box);
  };
  let last = 0;
  // A picture that may stay is followed by the next after such a time.
  window.setTimeout = ((call: () => void, ms = 0) => {
    if (!w.turned || ms <= 50 || ms >= 250) return later(call, ms);
    w.putOff.set(--last, { left: ms, call });
    return last;
  }) as never;
  window.clearTimeout = ((id?: number) => {
    if (!w.putOff.delete(id!)) forget(id);
  }) as never;
}

/** Another view with the time stopped, and the first frames of it drawn: the eye adapts to it, and the names go by the eye. */
const stage = (page: Page, view: ReturnType<typeof viewOf>) =>
  page.evaluate(async ({ utcMs, ...view }) => {
    const w = window as unknown as Scope,
      { renderer, state } = w.stellune,
      own = renderer.render;
    let drawn = 0;
    renderer.render = function (sky, ...rest) {
      own.call(renderer, sky, ...rest);
      if (sky.instant.utcMs === utcMs) drawn++;
    };
    state.rate = 0;
    state.utcMs = utcMs;
    Object.assign(state.view, view);
    skipFrames(true);
    skipFrames(false);
    while (drawn < 3) await w.run(1);
    await renderer.device.queue.onSubmittedWorkDone();
    skipFrames(true);
    renderer.render = own;
  }, view);

/** In a second. */
interface Counts {
  frames: number;
  /** All the names, and the station's on a canvas of its own. */
  names: number;
  own: number;
  scenes: number;
  /** The main thread, ms. */
  ms: number;
  /** The middle of the station's name at the beginning and the end, CSS pixels, and how far its canvas is from it. */
  from?: [number, number];
  to?: [number, number];
  off?: number;
}
/** Waits with the time stopped until nothing is written any more, lets it run for `before` seconds, and counts the next ones. */
const counted = (page: Page, before: number) =>
  page.evaluate(
    async ({ before, seconds, name }): Promise<Counts> => {
      const w = window as unknown as Scope,
        { renderer, state, names } = w.stellune;
      let clock = 0;
      const see = (now: number) => (clock = now);
      const turn = async (refreshes: number) => {
        for (let i = 0; i < refreshes; i++) {
          for (const [id, later] of [...w.putOff])
            if ((later.left -= 1000 / 60) <= 0) {
              w.putOff.delete(id);
              later.call();
            }
          requestAnimationFrame(see);
          await w.run(1);
          // What the GPU has done is known before the next one: no frame waits for it here.
          await renderer.device.queue.onSubmittedWorkDone();
        }
      };
      const middle = (): [number, number] | undefined => {
        const box = names().find(({ text }) => text === name)?.box;
        return box && [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
      };
      w.turned = true;
      // Nor may the browser's clock be ahead, by which the app knows when a hand last touched it.
      for (let i = 0, still = 0; (still < 45 || clock < performance.now()) && i < 6000; i++) {
        const { cleared } = w;
        await turn(1);
        still = w.cleared === cleared ? still + 1 : 0;
      }
      state.rate = 1;
      await turn(60 * before);
      const own = renderer.render;
      let frames = 0;
      renderer.render = function (...args) {
        frames++;
        own.apply(renderer, args);
      };
      const { cleared, moved } = w,
        scenes = renderer.sceneVersion,
        from = middle();
      w.spent = 0;
      w.timed = true;
      await turn(60 * seconds);
      w.timed = false;
      renderer.render = own;
      const to = middle(),
        canvas = document.querySelector('.moving-name:not([hidden])')?.getBoundingClientRect();
      const counts = {
        frames: frames / seconds,
        names: (w.cleared - cleared) / seconds,
        own: (w.moved - moved) / seconds,
        scenes: (renderer.sceneVersion - scenes) / seconds,
        ms: w.spent / seconds,
        from,
        to,
        off:
          to &&
          canvas &&
          Math.hypot((canvas.left + canvas.right) / 2 - to[0], (canvas.top + canvas.bottom) / 2 - to[1]),
      };
      state.rate = 0;
      w.turned = false;
      const put = [...w.putOff.values()];
      w.putOff.clear();
      for (const { call } of put) call();
      return counts;
    },
    { before, seconds: COUNTED, name: NAME },
  );

const builds = new Builds();
const browser = await launchChrome();
async function measure(build: string, own: boolean, when: Scene['when'], counts: Map<Name, Counts>) {
  const { site, utcMs } = PASSES[when];
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }),
    errors: string[] = [];
  await playStation(context);
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => m.type() === 'error' && !benign(m.text()) && errors.push(m.text()));
  await page.addInitScript(pace);
  await page.addInitScript(count);
  const query = new URLSearchParams({
    t: new Date(utcMs).toISOString(),
    lat: String(site.latitude),
    lon: String(site.longitude),
    h: String(site.height),
    land: 'field',
    fov: '60',
    rate: '0',
    presentation: 'adaptive',
    look: 'ISS',
  });
  await openSky(page, `${await builds.url(build)}?${query}`, { draw: false });
  // It is in the sky, if the build knows it.
  const known = await page.evaluate(
    async (most) => {
      const w = window as unknown as Scope;
      for (const end = performance.now() + most; performance.now() < end; ) {
        await w.run(1);
        if ((w.stellune.sky as Sky | undefined)?.station) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return false;
    },
    own ? 60_000 : 20_000,
  );
  assert.ok(known || !own, 'The station is not found');
  // Its passes and its path come after it, and the search index is made when idle.
  await page.waitForTimeout(3000);
  await page.evaluate(() => (window as unknown as Scope).run(1));
  for (const [name, scene] of scenes) {
    if (scene.when !== when || (scene.chosen && !known)) continue;
    await arrange(page, {});
    await stage(page, viewOf(scene));
    if (scene.chosen) await arrange(page, { object: NAME });
    counts.set(name, await counted(page, BEFORE[scene.when]));
    if (!own || name !== 'night, in the picture') continue;
    // As it looks.
    await page.evaluate(async () => {
      skipFrames(false);
      await (window as unknown as Scope).run(6);
    });
    await page.screenshot({ path: root + 'checks/out/awake.png' });
  }
  if (own) assert.deepEqual(errors, []);
  await context.close();
}

try {
  mkdirSync(root + 'checks/out', { recursive: true });
  const commit = (cwd: string) =>
    execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
  const others = process.argv.filter((a) => a.startsWith('--build=')).map((a) => a.slice('--build='.length));
  const all: Record<string, Record<string, Counts>> = {};
  let now!: Map<Name, Counts>;
  for (const build of [root, ...others]) {
    const counts = new Map<Name, Counts>();
    for (const when of ['night', 'day'] as const) await measure(build, build === root, when, counts);
    if (build === root) now = counts;
    all[commit(build)] = Object.fromEntries(counts);
    console.log(`\n${commit(build)}, in a second:`);
    console.table(
      Object.fromEntries(
        [...counts].map(([name, { frames, names, own, scenes, ms }]) => [
          name,
          { frames, 'all names': names, 'its name': own, scenes, 'main thread, ms': Number(ms.toFixed(1)) },
        ]),
      ),
    );
  }
  writeFileSync(root + 'checks/out/awake.json', JSON.stringify(all, null, 1));

  const of = (name: Name) => now.get(name)!;
  // By day without the station the picture rests: otherwise nothing could be seen to wake it.
  assert.ok(of('day, under the horizon').frames < 10, 'The picture never rests by day');
  // Where it changes nothing in the picture, all goes on as if it were not there.
  for (const when of ['night', 'day'] as const) {
    const without = of(`${when}, under the horizon`),
      alone = of(`${when}, out of the picture`);
    for (const what of ['frames', 'names', 'scenes'] as const)
      assert.ok(alone[what] <= without[what] + 1, `${when}: ${what} ${without[what]} → ${alone[what]} a second`);
  }
  const unseen = of('day, in the picture, too faint'),
    day = of('day, under the horizon');
  assert.ok(unseen.frames <= day.frames + 1, `Too faint to be seen, and ${unseen.frames} frames a second for it`);
  // In the picture its own name is drawn in every frame, and no other.
  const night = of('night, under the horizon'),
    there = of('night, in the picture');
  assert.ok(there.frames <= night.frames + 1, `${there.frames} frames a second for steps of under a pixel`);
  assert.ok(there.names <= night.names + 1, `All names written ${there.names} times a second`);
  assert.ok(there.own >= there.frames - 1, `Its name drawn ${there.own} times in ${there.frames} frames`);
  const { from, to, off } = there;
  assert.ok(from && to && Math.hypot(to[0] - from[0], to[1] - from[1]) > 20, 'Its name goes with it');
  assert.ok(off! < 1, `The canvas of its name is ${off} px beside it`);
  // Where its steps would be seen, every refresh has a frame.
  assert.ok(of('night, in a close picture').frames > 55, 'It goes in steps through a close view');
  console.log('What goes its own way wakes no more than the picture needs.');
} finally {
  await browser.close();
  await builds.close();
}
