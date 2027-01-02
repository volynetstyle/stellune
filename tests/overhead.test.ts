// The station in the world (src/app/objects/overhead.ts): it is there whenever it may be seen, whatever the reader did before, and
// costs nothing when it may not.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Overhead } from '../src/app/objects/overhead.ts';
import { observerFrame, type Site } from '../src/astro/earth.ts';
import type { Ephemeris } from '../src/astro/ephemeris.ts';
import { clipPiece, Orbit, readOrbit } from '../src/astro/orbit.ts';
import { observeStation } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { DEG } from '../src/astro/vec.ts';
import { loadEphemeris, projectPath } from './helpers.ts';

const orbit = new Orbit(readOrbit(new Uint8Array(readFileSync(projectPath('tests/fixtures/iss.sorb'))).buffer)),
  ephemeris = loadEphemeris();
const SECOND = 1000,
  MINUTE = 60 * SECOND,
  HOUR = 60 * MINUTE,
  DAY = Date.UTC(2026, 11, 29, 12);
/** The same day for a reader of some weeks later: only the archive has it. */
const LATER = DAY + 40 * 24 * HOUR;
const toronto: Site = { latitude: 43.6532, longitude: -79.3832, height: 76 },
  kyiv: Site = { latitude: 50.45, longitude: 30.52, height: 180 };
await ephemeris.prepare(instant(DAY).tdbSec);

/** The part of the way that holds from one time to another. */
const part = (from: number, to: number) =>
  new Orbit(orbit.pieces.flatMap((p) => clipPiece(p, instant(from).ttSec, instant(to).ttSec) ?? []));
const ends = Date.UTC(2000, 0, 1, 12) + (orbit.pieces.at(-1)!.to - 69.184) * 1000;

const elevation = (utcMs: number, site: Site) => {
  const t = instant(utcMs);
  return Math.asin(observeStation(orbit, ephemeris.chunk(t.tdbSec), observerFrame(site, t), t)!.direction[2]);
};
/** The next time from then on at which it stands well over a place. */
const nextUp = (after: number, site: Site) => {
  let t = after;
  while (!(elevation(t, site) > 5 * DEG)) t += MINUTE;
  return t;
};
/** And the next at which it is far under the horizon. */
const nextDown = (after: number, site: Site) => {
  let t = after;
  while (!(elevation(t, site) < -10 * DEG)) t += MINUTE;
  return t;
};

type Way = (from: number, to: number) => Promise<Orbit | undefined>;
/** With a site and an archive that count how often they are asked. */
function world({ near, far, sky = ephemeris }: { near?: () => Promise<Orbit>; far?: Way; sky?: Ephemeris } = {}) {
  const site = vi.fn(near ?? (() => Promise.resolve(orbit))),
    archive = vi.fn<Way>(far ?? (() => Promise.resolve(undefined))),
    overhead = new Overhead(sky, site, archive);
  return { overhead, site, archive };
}
/** The same ephemeris, which takes its time or fails. */
const slowed = (before: () => Promise<unknown>): Ephemeris =>
  Object.assign(Object.create(ephemeris) as Ephemeris, {
    prepare: async (tdb: number) => {
      await before();
      return ephemeris.prepare(tdb);
    },
  });
const takes =
  <T>(ms: number, what: () => T) =>
  () =>
    new Promise<T>((resolve) => setTimeout(() => resolve(what()), ms));

/** Frames for so long with the time stopped. */
const frames = async (overhead: Overhead, utcMs: number, site: Site, ms = 4000) => {
  for (let t = 0; t < ms; t += 100) {
    overhead.way(utcMs, site, 0);
    await vi.advanceTimersByTimeAsync(100);
  }
  return overhead.way(utcMs, site, 0);
};

beforeEach(
  () =>
    void vi.useFakeTimers({ now: DAY, toFake: ['Date', 'setTimeout', 'setInterval', 'clearInterval', 'performance'] }),
);
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('is there whenever it is over the horizon, and nowhere else but close to it', async () => {
  for (const site of [toronto, kyiv]) {
    const { overhead } = world();
    overhead.begin();
    let up = 0,
      given = 0;
    for (let t = DAY; t < DAY + 24 * HOUR; t += 20 * SECOND) {
      if ((t - DAY) % HOUR === 0) await frames(overhead, t, site);
      const way = overhead.way(t, site, 0),
        height = elevation(t, site);
      if (height > -0.9 * DEG) expect(way, new Date(t).toISOString()).toBe(orbit);
      if (height < -3 * DEG) expect(way, new Date(t).toISOString()).toBeUndefined();
      up += Number(height > 0);
      given += Number(way !== undefined);
    }
    expect(up).toBeGreaterThan(50);
    // It sleeps through nine tenths of the day.
    expect(given / (24 * 180)).toBeLessThan(0.1);
  }
});

it('thinks only where something changes', async () => {
  const { overhead } = world();
  overhead.begin();
  await frames(overhead, DAY, toronto);
  // Both stretches are known by now.
  const turn = vi.spyOn(overhead as unknown as { turn(): unknown }, 'turn');
  let changes = 0,
    before = overhead.way(DAY, toronto, 0);
  for (let t = DAY; t < DAY + 3.9 * HOUR; t += 16) {
    const way = overhead.way(t, toronto, 0);
    if (way !== before) changes++;
    before = way;
  }
  expect(turn.mock.calls.length).toBeLessThanOrEqual(changes + 1);
});

it('has the sky of a time and a place whatever was shown before', async () => {
  // The days around now come with the site, and those before them from the archive, each after its while.
  const t = { old: nextUp(DAY - 20 * HOUR, toronto), now: nextUp(DAY, toronto), down: nextDown(DAY, toronto) },
    begins = t.old + HOUR,
    near = part(begins, DAY + 24 * HOUR),
    right: Record<string, Orbit | undefined> = { old: orbit, now: near, down: undefined };
  const histories: (readonly [utcMs: number, site: Site, ms: number])[][] = [
    [],
    [[t.now, kyiv, 3000]],
    [
      [t.old, toronto, 2000],
      [t.now, toronto, 300],
    ],
    // A hand turns the time there and back before anything has come.
    Array.from({ length: 30 }, (_, i) => [DAY - Math.abs(15 - i) * HOUR, toronto, 100] as const),
    [
      [Date.UTC(1990, 0), toronto, 500],
      [DAY + 90 * 24 * HOUR, kyiv, 500],
      [t.old, kyiv, 900],
    ],
    // The time runs from the one into the other.
    Array.from({ length: 24 }, (_, i) => [begins - 2 * HOUR + i * 10 * MINUTE, toronto, 200] as const),
  ];
  for (const [i, history] of histories.entries())
    for (const [name, utcMs] of Object.entries(t)) {
      const { overhead } = world({
        near: takes(700, () => near),
        far: takes(900, () => orbit),
        sky: slowed(takes(150, () => undefined)),
      });
      overhead.begin();
      for (const [before, site, ms] of history) await frames(overhead, before, site, ms);
      const way = await frames(overhead, utcMs, toronto);
      expect(way, `${name} after history ${i}`).toBe(right[name]);
    }
});

it('is in the sky of another year, and of the days to come, without being asked for', async () => {
  for (const now of [LATER, DAY - 5 * 24 * HOUR]) {
    vi.setSystemTime(now);
    const { overhead, site, archive } = world({ far: () => Promise.resolve(orbit) }),
      t = nextUp(DAY, toronto);
    overhead.begin();
    expect(await frames(overhead, t, toronto)).toBe(orbit);
    expect(await frames(overhead, nextDown(t, toronto), toronto)).toBeUndefined();
    expect(site).not.toHaveBeenCalled();
    // What holds for all of these days is asked for once.
    await frames(overhead, t + 9 * HOUR, kyiv);
    expect(archive).toHaveBeenCalledTimes(1);
  }
});

it('fetches nothing while a hand turns the time', async () => {
  vi.setSystemTime(LATER);
  const { overhead, archive } = world({ far: () => Promise.resolve(orbit) });
  overhead.begin();
  for (let t = DAY - 900 * 24 * HOUR; t < DAY; t += 5 * 24 * HOUR) await frames(overhead, t, toronto, 200);
  expect(archive).not.toHaveBeenCalled();
  await frames(overhead, DAY, toronto);
  expect(archive).toHaveBeenCalledTimes(1);
  expect(overhead.at(DAY)).toBe(orbit);
});

it('has the next days before they are needed, and is never away in between', async () => {
  vi.setSystemTime(LATER);
  const border = DAY + 8 * HOUR;
  const { overhead } = world({
    far: async (from, to) => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const weeks = [
        [DAY - 12 * HOUR, border],
        [border, DAY + 24 * HOUR],
      ].filter(([a, b]) => instant(b!).ttSec > from && instant(a!).ttSec < to);
      return part(weeks[0]![0]!, weeks.at(-1)![1]!);
    },
  });
  overhead.begin();
  await frames(overhead, DAY, toronto);
  for (let t = DAY; t < DAY + 20 * HOUR; t += 30 * SECOND) {
    await vi.advanceTimersByTimeAsync(500);
    const way = overhead.way(t, toronto, 0);
    if (elevation(t, toronto) > 0) expect(way, new Date(t).toISOString()).toBeDefined();
  }
});

it('makes up nothing where nothing was published, and asks nobody for it', async () => {
  const { overhead, site, archive } = world();
  await frames(overhead, DAY, toronto);
  expect(site, 'before the sky is there').not.toHaveBeenCalled();
  overhead.begin();
  for (const t of [Date.UTC(1969, 6, 20), DAY + 90 * 24 * HOUR])
    expect(await frames(overhead, t, toronto)).toBeUndefined();
  expect(site).not.toHaveBeenCalled();
  expect(archive).not.toHaveBeenCalled();
  // The archive says that it has nothing for these, and is believed.
  expect(await frames(overhead, Date.UTC(2022, 7, 9), toronto)).toBeUndefined();
  expect(await frames(overhead, Date.UTC(2022, 7, 9), kyiv)).toBeUndefined();
  expect(archive).toHaveBeenCalledTimes(1);
});

it('reads the archive where the file of the site has grown old, and looks for a new one in six hours', async () => {
  vi.setSystemTime(ends - HOUR);
  const { overhead, site, archive } = world({ near: () => Promise.resolve(part(DAY - 24 * HOUR, ends - 12 * HOUR)) });
  overhead.begin();
  expect(await frames(overhead, ends - HOUR, toronto)).toBeUndefined();
  expect(overhead.covering(ends - 14 * HOUR, ends - 11 * HOUR)).toBeUndefined();
  expect(overhead.covering(ends - 14 * HOUR, ends - 13 * HOUR)).toBeDefined();
  expect(archive).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(6 * HOUR);
  expect(site).toHaveBeenCalledTimes(2);
});

it('asks the archive if the site has no file, and the site again after a while', async () => {
  let there = false;
  const t = nextUp(DAY, toronto),
    { overhead, site } = world({
      near: () => (there ? Promise.resolve(orbit) : Promise.reject(new Error('404'))),
      far: () => Promise.resolve(part(DAY - HOUR, DAY + 24 * HOUR)),
    });
  overhead.begin();
  expect(await frames(overhead, t, toronto)).toBeDefined();
  expect(site).toHaveBeenCalledTimes(1);
  // Soon at first, and then only when it is due. Another place is no reason.
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(site).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(30 * MINUTE);
  await frames(overhead, t, kyiv);
  await vi.advanceTimersByTimeAsync(5 * HOUR);
  expect(site).toHaveBeenCalledTimes(4);
  there = true;
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(await frames(overhead, t, toronto)).toBe(orbit);
  expect(site).toHaveBeenCalledTimes(5);
});

it('leaves the sky as it was while the archive does not answer, and tries again in a minute', async () => {
  vi.setSystemTime(LATER);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  let there = false;
  const t = nextUp(DAY, toronto),
    { overhead, archive } = world({
      far: () => (there ? Promise.resolve(orbit) : Promise.reject(new Error('offline'))),
    });
  overhead.begin();
  expect(await frames(overhead, t, toronto)).toBeUndefined();
  expect(archive).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledTimes(1);
  there = true;
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(await frames(overhead, t, toronto)).toBe(orbit);
});

it('is in the sky also while it is not known when it is up', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  let broken = true;
  const t = nextUp(DAY, toronto),
    down = nextDown(DAY, toronto),
    { overhead } = world({
      sky: slowed(() => (broken ? Promise.reject(new Error('offline')) : Promise.resolve())),
    });
  overhead.begin();
  expect(await frames(overhead, t, toronto)).toBe(orbit);
  // Placed for nothing, but not wrongly: it is under the horizon, where the picture does not show it.
  expect(await frames(overhead, down, toronto)).toBe(orbit);
  // Once for each stretch and the one after it, and not in every frame.
  expect(warn.mock.calls.length).toBeLessThanOrEqual(4);
  broken = false;
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(await frames(overhead, down, toronto)).toBeUndefined();
  expect(await frames(overhead, t, toronto)).toBe(orbit);
});
