// On which side of the Sun the Moon and Venus are, for the words on the card (src/app/objects/sight.ts): at any place and
// hour, against the ephemeris.
import { expect, it } from 'vitest';
import { eastOfSun, endOfDay } from '../src/app/objects/sight.ts';
import { observeSky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { angle, DEG } from '../src/astro/vec.ts';
import { loadEphemeris } from './helpers.ts';

const ephemeris = loadEphemeris();
const HOUR = 3_600_000;
const PLACES = [0, 35, -35, 60, -60, 72, -72, 85].map((latitude) => ({ latitude, longitude: 40, height: 0 }));

it('knows a growing Moon at any latitude and hour', async () => {
  const start = Date.UTC(2026, 5, 1);
  await ephemeris.prepare(instant(start).tdbSec);
  let asked = 0;
  // Two months, at hours that go around the day.
  for (let t = start; t < start + 59 * 24 * HOUR; t += 29 * HOUR)
    for (const site of PLACES) {
      const sky = observeSky(ephemeris, site, t),
        lit = sky.moon.illuminatedFraction;
      // As the card asks it: of a crescent, and of a Moon that is almost full.
      if (lit < 0.004 || lit > 0.985) continue;
      const grows = observeSky(ephemeris, site, t + 6 * HOUR).moon.illuminatedFraction > lit;
      expect(
        eastOfSun(sky.sun.direction, sky.moon.direction, site.latitude),
        `${site.latitude}° ${new Date(t).toISOString()} ${lit}`,
      ).toBe(grows);
      asked++;
    }
  expect(asked).toBeGreaterThan(300);
});

it('gives a thin Moon and Venus to the end of the day at which they are seen', async () => {
  const start = Date.UTC(2026, 0, 1);
  await ephemeris.prepare(instant(start).tdbSec);
  const said = new Set<string>();
  for (let t = start; t < start + 365 * 24 * HOUR; t += 7 * HOUR)
    for (const site of PLACES) {
      const sky = observeSky(ephemeris, site, t),
        { sun } = sky,
        down = sun.direction[2] < -4 * DEG && sun.direction[2] > -14 * DEG;
      if (!down) continue;
      for (const body of [sky.moon, sky.planets.find(({ name }) => name === 'venus')!]) {
        const to = body.direction;
        if (to[2] < 10 * DEG || angle(to, sun.direction) > 50 * DEG) continue;
        const time = endOfDay(sun.direction, to, site.latitude);
        if (!time) continue;
        said.add(time);
        // The Sun goes down in an evening and comes up in a morning.
        const later = observeSky(ephemeris, site, t + 600_000).sun.direction[2];
        expect(later < sun.direction[2], `${site.latitude}° ${new Date(t).toISOString()} ${time}`).toBe(
          time === 'evening',
        );
      }
    }
  expect(said.size).toBe(2);
});
