import { expect, it } from 'vitest';
import { horizontal } from '../src/astro/earth.ts';
import { observeSkyAt } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { DEG } from '../src/astro/vec.ts';
import { Daylight, sunElevation } from '../src/app/timeline/daylight.ts';
import { loadEphemeris } from './helpers.ts';

const DAY = 86_400_000;
const site = (latitude: number, longitude = 0) => ({ latitude, longitude, height: 0 });
const kyiv = site(50.45, 30.52),
  from = Date.UTC(2026, 11, 18);

it('has the Sun where the ephemeris has it, to a fifth of a mark', async () => {
  const ephemeris = loadEphemeris();
  let worst = 0;
  for (const year of [1900, 1950, 2000, 2026, 2050, 2099])
    for (let k = 0; k < 12; k++) {
      const place = site(-75 + 13 * k, 33 * k - 180),
        t = instant(Date.UTC(year, k, 2 + 2 * k, (5 * k) % 24, 17));
      const sky = observeSkyAt(await ephemeris.prepare(t.tdbSec), place, t, { dut1: 0, xp: 0, yp: 0 });
      worst = Math.max(worst, Math.abs(sunElevation(t.utcMs, place) - horizontal(sky.sun.direction).elevation / DEG));
    }
  // The sky turns by 0.25° in a minute.
  expect(worst).toBeLessThan(0.05);
});

it('finds the two ends of the day and of the dark night', () => {
  const day = [...new Daylight().between(from, from + DAY, kyiv)];
  expect(day.map((c) => c.of)).toEqual(['dark', 'sun', 'sun', 'dark']);
  const heights = day.map((c) => sunElevation(c.utcMs, kyiv));
  for (const [i, h] of [-18, -50 / 60, -50 / 60, -18].entries()) expect(heights[i]).toBeCloseTo(h, 2);
  expect([...new Daylight().between(day[1]!.utcMs, day[2]!.utcMs, kyiv)].map((c) => c.of)).toEqual(['sun', 'sun']);
});

it('has no marks where the Sun does not set, and follows another place', () => {
  const daylight = new Daylight(),
    june = Date.UTC(2026, 5, 21),
    north = site(78);
  expect([...daylight.between(june, june + DAY, north)]).toEqual([]);
  // Kyiv has no dark night in June.
  expect([...daylight.between(june, june + DAY, kyiv)].map((c) => c.of)).toEqual(['sun', 'sun']);
});
