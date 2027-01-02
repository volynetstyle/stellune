// What goes its own way over the sky (src/app/sky/movers.ts), and what it asks of whoever plans the frames: nothing where the
// picture does not show it, and never by its name.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LONGEST, Stillness, sweeps } from '../src/app/runtime/stillness.ts';
import { movers, moves, swiftest, type Mover } from '../src/app/sky/movers.ts';
import { STATION } from '../src/astro/catalog.ts';
import { observerFrame, type Site } from '../src/astro/earth.ts';
import { Orbit, readOrbit } from '../src/astro/orbit.ts';
import { observeStation, type Sky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { angle, DEG, type Vec3 } from '../src/astro/vec.ts';
import { pointShows } from '../src/render/points.ts';
import { loadEphemeris, projectPath } from './helpers.ts';

const orbit = new Orbit(readOrbit(new Uint8Array(readFileSync(projectPath('tests/fixtures/iss.sorb'))).buffer)),
  { cities } = JSON.parse(readFileSync(projectPath('tests/fixtures/iss.json'), 'utf8')) as {
    cities: Record<string, Site>;
  };
const ephemeris = loadEphemeris();
await ephemeris.prepare(instant(Date.UTC(2026, 11, 29)).tdbSec);
/** Over Toronto, in the pass of 29 December 2026 that goes 88° high. */
function seen(utcMs: number) {
  const t = instant(utcMs);
  return observeStation(orbit, ephemeris.chunk(t.tdbSec), observerFrame(cities.Toronto!, t), t)!;
}
const PASS = Date.UTC(2026, 11, 29, 11, 6);

describe('the speed of a satellite', () => {
  it('is never more than is said, and close to it overhead', () => {
    let closest = 0;
    for (let t = PASS - 300_000; t < PASS + 300_000; t += 1000) {
      const now = seen(t),
        then = seen(t + 1000),
        most = Math.max(now.speed, then.speed),
        went = angle(now.direction, then.direction);
      // Between the two it may be a little closer.
      expect(went).toBeLessThan(1.001 * most);
      closest = Math.max(closest, went / most);
    }
    expect(closest).toBeGreaterThan(0.85);
  });
});

describe('the swiftest in the picture', () => {
  const up: Vec3 = [0, 0, 1];
  const mover = (more: Partial<Mover> = {}): Mover => ({
    id: STATION,
    direction: up,
    magnitude: -3,
    speed: 0.019,
    ...more,
  });
  const shown = { shows: () => true },
    unseen = { shows: () => false };

  it('is nothing without one, outside the picture, or without light', () => {
    expect(swiftest([], shown, {}, 250)).toBe(0);
    expect(swiftest([mover()], unseen, {}, 250)).toBe(0);
    expect(swiftest([mover({ magnitude: undefined })], shown, {}, 250)).toBe(0);
    expect(swiftest([mover()], shown, {}, 250)).toBeCloseTo(1.9e-5, 12);
  });

  it('is the one that the view goes with, seen or not: the sky goes by it', () => {
    expect(swiftest([mover({ magnitude: undefined })], unseen, { led: STATION }, 250)).toBeCloseTo(1.9e-5, 12);
    expect(swiftest([mover()], unseen, { led: STATION - 1, marked: STATION }, 250)).toBe(0);
  });

  it('is the marked one wherever its ring is, which needs no light', () => {
    const faint = { shows: (_: Vec3, v: number) => v < -10 };
    expect(swiftest([mover()], faint, {}, 250)).toBe(0);
    expect(swiftest([mover()], faint, { marked: STATION }, 250)).toBeCloseTo(1.9e-5, 12);
    expect(swiftest([mover({ magnitude: undefined })], faint, { marked: STATION }, 250)).toBeCloseTo(1.9e-5, 12);
  });

  it('is found among any number of them, and only among those that are seen', () => {
    const high: Vec3 = [0, 0.6, 0.8],
      all = [mover({ id: 7, speed: 0.01 }), mover({ id: 8, speed: 0.03, direction: high }), mover({ speed: 0.02 })];
    expect(swiftest(all, shown, {}, 250)).toBeCloseTo(3e-5, 12);
    expect(swiftest(all, { shows: (at) => at !== high }, {}, 250)).toBeCloseTo(2e-5, 12);
  });

  it('counts before it comes into the picture, by as far as it goes while that stays', () => {
    let ahead = 0;
    swiftest([mover()], { shows: (_, __, reach) => ((ahead = reach), true) }, {}, 250);
    expect(ahead).toBeCloseTo(0.019 / 4, 12);
  });

  it('comes from the sky, where the station is the only one so far', () => {
    expect(movers({} as Sky)).toEqual([]);
    const station = seen(PASS);
    expect(movers({ station } as Sky)).toEqual([
      { id: STATION, direction: station.direction, magnitude: station.magnitude, speed: station.speed },
    ]);
    expect([moves(STATION), moves(0)]).toEqual([true, false]);
  });
});

describe('the frames for it', () => {
  const overhead = 0.019 / 1000,
    pixel = (fov: number) => (fov * DEG) / 1080;
  afterEach(() => vi.unstubAllGlobals());

  it('are as many as the display has only where it goes by more than a pixel from one at rest to the next', () => {
    expect([90, 30, 10, 1].map((fov) => sweeps(1, pixel(fov), overhead))).toEqual([false, true, true, true]);
    expect(sweeps(0, pixel(1), overhead)).toBe(false);
    expect(sweeps(60, pixel(90), overhead)).toBe(true);
    expect(sweeps(1, pixel(1), 0)).toBe(false);
  });

  it('are by day as few as without it, unless it is seen: then it goes by no more than a quarter of a pixel', async () => {
    vi.stubGlobal('addEventListener', () => {});
    vi.stubGlobal('document', { addEventListener: () => {} });
    const view = { pixelAngle: pixel(60) },
      renderer = { view, twinkles: async () => false, preparing: false, stars: { easing: false } },
      stillness = new Stillness(renderer as never, () => {});
    const settled = performance.now() + 11_000;
    // Whether anything twinkles is asked, and known by the next frame.
    expect(stillness.until(settled, false, 1)).toBe(0);
    await new Promise((resolve) => setTimeout(resolve));
    expect(stillness.until(settled + 1, false, 1)).toBe(LONGEST);
    expect(stillness.until(settled + 2, false, 1, overhead)).toBeCloseTo((0.25 * view.pixelAngle) / overhead, 9);
    expect(stillness.until(settled + 3, false, 0, overhead)).toBe(LONGEST);
  });

  it('are not asked for a light that the day hides', () => {
    // Exposure and adapted luminance as measured by day and on a moonless night (presentation.test.ts).
    const shows = (v: number, exposure: number, adapted: number) =>
      pointShows(v, (60 * DEG) / 720, 1.5, exposure, exposure * adapted);
    expect(shows(-2, 97, 2.1e-4)).toBe(true);
    expect(shows(-2, 3.5e-5, 5000)).toBe(false);
    expect(shows(-Infinity, 3.5e-5, 5000)).toBe(true);
  });
});
