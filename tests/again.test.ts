// When the card tells to look again (src/app/objects/again.ts), against the ephemeris itself.
import { describe, expect, it } from 'vitest';
import { againWords, lookAgain, skyBend } from '../src/app/objects/again.ts';
import { sunElevation } from '../src/app/timeline/daylight.ts';
import { observeSky, type Sky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { DEG } from '../src/astro/vec.ts';
import { loadEphemeris } from './helpers.ts';

const ephemeris = loadEphemeris();
const MINUTE = 60_000,
  HOUR = 60 * MINUTE;
const PLACES = [0, 35, -35, 50.45, 62, -70, 78, 90].map((latitude) => ({ latitude, longitude: 15, height: 0 }));
const BODIES = ['moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn'] as const;
type Name = (typeof BODIES)[number];
const up = (sky: Sky, name: Name) =>
  (name === 'moon' ? sky.moon : sky.planets.find((planet) => planet.name === name)!).direction[2];
const DARK = [-18, -12, -6];

describe('the time to look again', () => {
  it('is what the sky does within the next day', async () => {
    const STEP = 5;
    let most = 0;
    const kinds = new Set<string>();
    for (const now of [
      Date.UTC(2026, 0, 14, 11),
      Date.UTC(2026, 2, 20, 16),
      Date.UTC(2026, 5, 21, 10),
      Date.UTC(2026, 9, 3, 6),
    ]) {
      await ephemeris.prepare(instant(now).tdbSec);
      for (const site of PLACES) {
        const skies = Array.from({ length: (24 * 60) / STEP + 1 }, (_, i) =>
          observeSky(ephemeris, site, now + i * STEP * MINUTE),
        );
        const degrees = (sine: number) => Math.asin(sine) / DEG;
        for (const name of BODIES) {
          let asked = 0;
          const again = lookAgain(
            (t) => {
              asked++;
              return up(observeSky(ephemeris, site, t), name);
            },
            site,
            now,
          );
          most = Math.max(most, asked);
          const told = `${name} ${site.latitude}° ${new Date(now).toISOString()} ${JSON.stringify(again)}`;
          expect(again, told).toBeDefined();
          kinds.add(again === 'never' ? again : `${again!.sun}`);
          /** Of the looks up to a time, the most one after another that have it up in such a sky. */
          const inRow = (sun: number, until = Infinity) => {
            let row = 0,
              longest = 0;
            for (const sky of skies) {
              const seen =
                sky.instant.utcMs < until && degrees(sky.sun.direction[2]) < sun - 0.1 && degrees(up(sky, name)) > 10.1;
              longest = Math.max(longest, (row = seen ? row + 1 : 0));
            }
            return longest;
          };
          // Five looks are twenty minutes. A sky as dark as that now has shown that it is not enough.
          const missed = (sun: number, until?: number) =>
            sunElevation(now, site) > sun && inRow(sun, until) >= 5 ? sun : undefined;
          for (const sun of DARK) {
            if (again !== 'never' && sun === again!.sun) {
              expect(missed(sun, again!.from), told).toBeUndefined();
              break;
            }
            expect(missed(sun), told).toBeUndefined();
          }
          if (again === 'never') continue;
          const { from, to, sun } = again!;
          expect(to - from, told).toBeGreaterThanOrEqual(15 * MINUTE);
          const within = skies.filter(({ instant: { utcMs } }) => utcMs >= from && utcMs <= to);
          expect(
            within.every((sky) => degrees(sky.sun.direction[2]) < sun + 0.1 && degrees(up(sky, name)) > 9.99),
            told,
          ).toBe(true);
        }
      }
    }
    // The whole of it: what a card may ask of the sky at once.
    expect(most).toBeLessThan(100);
    expect([...kinds].sort()).toEqual(['-12', '-18', '-6', 'never']);
  });

  it('knows how much an elevation can bend', async () => {
    const start = Date.UTC(2026, 0, 1),
      h = 10 * MINUTE;
    await ephemeris.prepare(instant(start).tdbSec);
    for (const site of PLACES) {
      const limit = skyBend(site.latitude);
      let most = 0;
      // Through a month, at hours that go around the day.
      for (let t = start; t < start + 29 * 24 * HOUR; t += 7 * HOUR) {
        const [a, b, c] = [t - h, t, t + h].map((t) => observeSky(ephemeris, site, t)) as [Sky, Sky, Sky];
        for (const name of BODIES)
          most = Math.max(most, Math.abs(up(a, name) - 2 * up(b, name) + up(c, name)) / h ** 2);
      }
      expect(most, `${site.latitude}°`).toBeLessThan(limit);
    }
  });

  it('takes what there is of a summer night, and knows where there is none', () => {
    const always = () => 1,
      never = () => -0.5,
      kyiv = PLACES[3]!,
      june = Date.UTC(2026, 5, 21, 10);
    expect(lookAgain(always, kyiv, Date.UTC(2026, 11, 21, 10))).toMatchObject({ sun: -18 });
    expect(lookAgain(always, kyiv, june)).toMatchObject({ sun: -12 });
    expect(lookAgain(always, PLACES[4]!, june)).toBe('never');
    expect(lookAgain(never, kyiv, june)).toBe('never');
    expect(lookAgain(() => NaN, kyiv, june)).toBeUndefined();
  });

  it('is told in whole minutes that are within it', () => {
    const clock = (t: number) => new Date(t).toISOString().slice(11, 19),
      from = Date.UTC(2026, 0, 1, 21, 39, 20),
      to = Date.UTC(2026, 0, 2, 2, 10, 50);
    expect(againWords({ from, to, sun: -18 }, clock)).toBe(
      'Look again from 21:40:00 to 02:10:00, when it is well up after dark.',
    );
    expect(againWords({ from, to, sun: -12 }, clock)).toContain('not fully dark');
    expect(againWords('never', clock)).toBe('In the next 24 hours it hardly gets over 10° in a dark sky.');
  });
});
