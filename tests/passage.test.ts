// The times of rise and set on the object card (src/app/objects/passage.ts), against the ephemeris itself.
import { describe, expect, it } from 'vitest';
import { passage } from '../src/app/objects/passage.ts';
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
          { before, rise, set } = passage(at, kyiv.latitude, HORIZON, now)!;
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

  it('has none for the Sun of a polar night', () => {
    const north = { latitude: 78.2, longitude: 15.6, height: 0 };
    expect(passage((t) => observeSky(ephemeris, north, t).sun.direction, 78.2, HORIZON, noon)).toBeUndefined();
  });
});
