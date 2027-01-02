// The station for a reader who has not asked for it (src/app/objects/overhead.ts): it is there whenever it may be seen, and
// costs nothing when it may not.
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Overhead } from '../src/app/objects/overhead.ts';
import { observerFrame, type Site } from '../src/astro/earth.ts';
import { Orbit, readOrbit } from '../src/astro/orbit.ts';
import { observeStation } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { DEG } from '../src/astro/vec.ts';
import { loadEphemeris, projectPath } from './helpers.ts';

const orbit = new Orbit(readOrbit(new Uint8Array(readFileSync(projectPath('tests/fixtures/iss.sorb'))).buffer)),
  ephemeris = loadEphemeris();
const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = Date.UTC(2026, 11, 29, 12);
const toronto: Site = { latitude: 43.6532, longitude: -79.3832, height: 76 },
  kyiv: Site = { latitude: 50.45, longitude: 30.52, height: 180 };
await ephemeris.prepare(instant(DAY).tdbSec);

const elevation = (utcMs: number, site: Site) => {
  const t = instant(utcMs);
  return Math.asin(observeStation(orbit, ephemeris.chunk(t.tdbSec), observerFrame(site, t), t)!.direction[2]);
};
/** How often it had to think anew. */
const thinking = (overhead: Overhead) => vi.spyOn(overhead as unknown as { turn(): unknown }, 'turn');
/** The next time from then on at which it stands well over a place. */
const nextUp = (after: number, site: Site) => {
  let t = after;
  while (!(elevation(t, site) > 5 * DEG)) t += MINUTE;
  return t;
};
/** The same ephemeris, which takes its time or fails. */
const slowed = (before: () => Promise<unknown>): typeof ephemeris =>
  Object.assign(Object.create(ephemeris) as typeof ephemeris, {
    prepare: async (tdb: number) => {
      await before();
      return ephemeris.prepare(tdb);
    },
  });
/** Until nothing more is looked for. */
const settled = async (overhead: Overhead, utcMs: number, site: Site) => {
  for (let i = 0; i < 20; i++) {
    overhead.way(utcMs, site, 0);
    await vi.advanceTimersByTimeAsync(200);
  }
};

beforeEach(() => void vi.useFakeTimers({ now: DAY, toFake: ['Date', 'setTimeout', 'setInterval', 'clearInterval'] }));
afterEach(() => void vi.useRealTimers());

it('is there whenever it is over the horizon, and nowhere else but close to it', async () => {
  for (const site of [toronto, kyiv]) {
    const overhead = new Overhead(ephemeris, () => Promise.resolve(orbit));
    overhead.begin();
    let up = 0,
      given = 0;
    await settled(overhead, DAY, site);
    for (let t = DAY; t < DAY + 24 * HOUR; t += 20_000) {
      if ((t - DAY) % HOUR === 0) await settled(overhead, t, site);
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
  const overhead = new Overhead(ephemeris, () => Promise.resolve(orbit));
  overhead.begin();
  await settled(overhead, DAY, toronto);
  // Both stretches are known by now.
  const turn = thinking(overhead);
  let changes = 0,
    before = overhead.way(DAY, toronto, 0);
  for (let t = DAY; t < DAY + 3.9 * HOUR; t += 16) {
    const way = overhead.way(t, toronto, 0);
    if (way !== before) changes++;
    before = way;
  }
  expect(turn.mock.calls.length).toBeLessThanOrEqual(changes + 1);
});

it('is worked out again for another place', async () => {
  const overhead = new Overhead(ephemeris, () => Promise.resolve(orbit));
  overhead.begin();
  await settled(overhead, DAY, toronto);
  let t = DAY;
  while (!(elevation(t, kyiv) > 5 * DEG && elevation(t, toronto) < -5 * DEG)) t += MINUTE;
  await settled(overhead, t, toronto);
  expect(overhead.way(t, toronto, 0)).toBeUndefined();
  await settled(overhead, t, kyiv);
  expect(overhead.way(t, kyiv, 0)).toBe(orbit);
});

it('asks for nothing before the sky is there, nor for other days, and once for these', async () => {
  const read = vi.fn(() => Promise.resolve(orbit)),
    overhead = new Overhead(ephemeris, read);
  await settled(overhead, DAY, toronto);
  expect(read).not.toHaveBeenCalled();
  overhead.begin();
  await settled(overhead, DAY - 90 * 24 * HOUR, toronto);
  await settled(overhead, DAY + 90 * 24 * HOUR, toronto);
  expect(read).not.toHaveBeenCalled();
  await settled(overhead, DAY, toronto);
  await settled(overhead, DAY + 2 * HOUR, kyiv);
  expect(read).toHaveBeenCalledTimes(1);
});

it('makes up nothing for the time after its file, and looks for a new one in six hours', async () => {
  const read = vi.fn(() => Promise.resolve(orbit)),
    overhead = new Overhead(ephemeris, read),
    end = Date.UTC(2000, 0, 1, 12) + (orbit.pieces.at(-1)!.to - 69.184) * 1000;
  vi.setSystemTime(end + HOUR);
  overhead.begin();
  for (let t = end + MINUTE; t < end + 20 * HOUR; t += HOUR) {
    await settled(overhead, t, toronto);
    expect(overhead.way(t, toronto, 0)).toBeUndefined();
  }
  expect(overhead.covering(end - HOUR, end + HOUR)).toBeUndefined();
  expect(overhead.covering(end - 2 * HOUR, end - HOUR)).toBe(orbit);
  await vi.advanceTimersByTimeAsync(6 * HOUR);
  expect(read.mock.calls.length).toBeGreaterThan(1);
});

it('comes in the end, however the time and the place were changed while it was looked for', async () => {
  const slow = slowed(() => new Promise((resolve) => setTimeout(resolve, 700))),
    overhead = new Overhead(slow, () => Promise.resolve(orbit));
  overhead.begin();
  for (let i = 0; i < 4; i++) {
    const site = i % 2 ? kyiv : toronto,
      t = nextUp(DAY + i * 6 * HOUR, site);
    // Each change comes before the search for the one before has ended.
    for (const [away, place] of [
      [9 * HOUR, site],
      [-5 * HOUR, kyiv],
      [4 * HOUR, toronto],
      [0, site],
      [-4 * HOUR, site],
    ] as const) {
      overhead.way(t + away, place, 0);
      await vi.advanceTimersByTimeAsync(300);
    }
    await settled(overhead, t, site);
    expect(overhead.way(t, site, 0), new Date(t).toISOString()).toBe(orbit);
  }
});

it('does not take a search that failed for a station that is down', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  let broken = true;
  const overhead = new Overhead(
      slowed(() => (broken ? Promise.reject(new Error('offline')) : Promise.resolve())),
      () => Promise.resolve(orbit),
    ),
    t = nextUp(DAY, toronto);
  overhead.begin();
  await settled(overhead, t, toronto);
  expect(overhead.way(t, toronto, 0)).toBeUndefined();
  // Once for this stretch and once for the next one, and not in every frame.
  expect(warn.mock.calls.length).toBeLessThanOrEqual(2);
  broken = false;
  await vi.advanceTimersByTimeAsync(MINUTE);
  await settled(overhead, t, toronto);
  expect(overhead.way(t, toronto, 0)).toBe(orbit);
  warn.mockRestore();
});

it('leaves the sky as it was without a file, and tries again', async () => {
  let there = false;
  const read = vi.fn(() => (there ? Promise.resolve(orbit) : Promise.reject(new Error('404')))),
    overhead = new Overhead(ephemeris, read);
  overhead.begin();
  await settled(overhead, DAY, toronto);
  expect(overhead.way(DAY, toronto, 0)).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(1);
  // Soon at first, and then only when it is due. Another place is no reason.
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(read).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(30 * MINUTE);
  await settled(overhead, DAY, kyiv);
  await vi.advanceTimersByTimeAsync(5 * HOUR);
  expect(read).toHaveBeenCalledTimes(4);
  there = true;
  await vi.advanceTimersByTimeAsync(HOUR);
  await settled(overhead, DAY, toronto);
  expect(read).toHaveBeenCalledTimes(5);
  expect(overhead.covering(DAY, DAY + HOUR)).toBe(orbit);
});
