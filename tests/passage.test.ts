// The times of rise and set on the object card (src/app/objects/passage.ts), against the ephemeris itself.
import { describe, expect, it } from 'vitest';
import { passage, type Passage } from '../src/app/objects/passage.ts';
import { horizontal } from '../src/astro/earth.ts';
import { observeSky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { DEG, type Vec3 } from '../src/astro/vec.ts';
import { loadEphemeris } from './helpers.ts';

const ephemeris = loadEphemeris();
const kyiv = { latitude: 50.45, longitude: 30.52, height: 180 };
const noon = Date.UTC(2026, 11, 28, 12),
  HORIZON = (-50 / 60) * DEG;

describe('rise and set', async () => {
  await ephemeris.prepare(instant(noon).tdbSec);
  for (const body of ['sun', 'moon'] as const) {
    const at = (t: number): Vec3 => observeSky(ephemeris, kyiv, t)[body].direction;
    const elevation = (t: number) => horizontal(at(t)).elevation;

    it(`finds where the ${body} crosses the horizon, at any hour`, () => {
      for (let hour = 0; hour < 24; hour += 3) {
        const now = noon + hour * 3_600_000,
          { before, rise, set } = passage(at, kyiv.latitude, HORIZON, now) as Required<Passage>;
        for (const t of [before, rise, set])
          expect(Math.abs(elevation(t) - HORIZON) / DEG, `${hour} h`).toBeLessThan(0.01);
        expect(elevation(rise + 60_000)).toBeGreaterThan(HORIZON);
        expect(elevation(set + 60_000)).toBeLessThan(HORIZON);
        expect(before).toBeLessThan(rise);
        expect(rise).toBeLessThan(set);
        expect(set).toBeGreaterThan(now - 1000);
        expect(before).toBeLessThan(now + 1000);
        // Up now exactly if it has risen.
        expect(elevation(now) > HORIZON).toBe(rise < now);
      }
    });
  }

  /** Every crossing within two days, seen by a look every four minutes. */
  const crossings = (elevation: (t: number) => number, from: number, to: number) => {
    const found: { t: number; up: boolean }[] = [];
    let last = elevation(from) > HORIZON;
    for (let t = from + 240_000; t <= to; t += 240_000) {
      const now = elevation(t) > HORIZON;
      if (now !== last) found.push({ t, up: now });
      last = now;
    }
    return found;
  };
  const HOUR = 3_600_000;
  it.each([0, 45, -60, 65.7, 67.4, -70, 78.2, 85, 89.9])(
    'is what the sky does at the latitude %d',
    async (latitude) => {
      const site = { latitude, longitude: 15.6, height: 0 };
      // The solstices, and an equinox: the Sun grazes the horizon at the polar circle, and creeps along it at the pole.
      for (const day of [Date.UTC(2026, 5, 21, 3), Date.UTC(2026, 2, 20, 15), Date.UTC(2026, 11, 21, 11)]) {
        await ephemeris.prepare(instant(day).tdbSec);
        for (const body of ['sun', 'moon'] as const) {
          const at = (t: number): Vec3 => observeSky(ephemeris, site, t)[body].direction,
            elevation = (t: number) => horizontal(at(t)).elevation,
            seen = crossings(elevation, day - 26 * HOUR, day + 46 * HOUR);
          const said = passage(at, latitude, HORIZON, day),
            told = `${latitude}° ${body} ${new Date(day).toISOString()} ${JSON.stringify(said)}`,
            up = elevation(day) > HORIZON;
          const first = (up: boolean, from: number, to: number) =>
            seen.find((x) => x.up === up && x.t > from && x.t <= to)?.t;
          const rise = up ? seen.findLast((x) => x.up && x.t <= day)?.t : first(true, day, day + 25 * HOUR),
            set = up ? first(false, day, day + 25 * HOUR) : rise && first(false, rise, rise + 25 * HOUR);
          for (const [name, wanted, given] of [
            ['rise', rise, said?.rise],
            ['set', set, said?.set],
          ] as const) {
            // At the very end of the time either answer will do.
            if (wanted !== undefined && Math.abs(wanted - day) > 24.8 * HOUR) continue;
            if (given !== undefined && Math.abs(given - day) > 24.8 * HOUR) continue;
            expect(given === undefined, `${name} ${told}`).toBe(wanted === undefined);
            if (wanted !== undefined) expect(Math.abs(given! - wanted), `${name} ${told}`).toBeLessThan(300_000);
          }
        }
      }
    },
  );

  it('has none for a star that goes around the pole, and both for one that just dips under', () => {
    // A star of a declination, on a sky that turns once in a sidereal day.
    const star =
      (declination: number, latitude: number) =>
      (t: number): Vec3 => {
        const hour = ((t / 86_400_000) * 1.00273790935 * 2 * Math.PI) % (2 * Math.PI),
          [sd, cd] = [Math.sin(declination * DEG), Math.cos(declination * DEG)],
          [sl, cl] = [Math.sin(latitude * DEG), Math.cos(latitude * DEG)];
        return [-cd * Math.sin(hour), sd * cl - cd * sl * Math.cos(hour), sd * sl + cd * cl * Math.cos(hour)];
      };
    const of = (declination: number, latitude: number, hour = 0) =>
      passage(star(declination, latitude), latitude, 0, hour * HOUR);
    for (let hour = 0; hour < 24; hour += 5) {
      expect(of(60, 50, hour)).toBeUndefined();
      expect(of(-60, 50, hour)).toBeUndefined();
      expect(of(60, -50, hour)).toBeUndefined();
      // 0.01° from the edge, on either side: it touches the horizon at its lowest point, or stays over it.
      expect(of(40.01, 50, hour)).toBeUndefined();
      const { rise, set } = of(39.99, 50, hour)!;
      expect(Math.abs(star(39.99, 50)(rise!)[2])).toBeLessThan(1e-4);
      expect(Math.abs(star(39.99, 50)(set!)[2])).toBeLessThan(1e-4);
      expect(set! - rise!).toBeGreaterThan(23 * HOUR);
      const south = of(-39.99, 50, hour)!;
      expect(south.set! - south.rise!).toBeLessThan(1 * HOUR);
    }
  });
});
