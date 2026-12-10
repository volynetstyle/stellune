import { describe, expect, it } from 'vitest';
import { earthOrientation } from '../src/astro/earth.ts';
import { instant } from '../src/astro/time.ts';

describe('time scales', () => {
  it('follows the leap-second table', () => {
    const t = instant(Date.UTC(2026, 0, 1));
    expect(t.ttSec - (Date.UTC(2026, 0, 1) - Date.UTC(2000, 0, 1, 12)) / 1000).toBeCloseTo(37 + 32.184, 6);
    expect(Math.abs(t.tdbSec - t.ttSec)).toBeLessThan(0.0017);
  });
  it('is a function of the instant only', () => {
    expect(instant(1.7e12 + 0.5).ttSec - instant(1.7e12).ttSec).toBeCloseTo(0.0005, 6);
  });
  it('carries UT1 − UTC into the Earth rotation, even at the same TT (no stale sidereal time)', () => {
    const a = instant(1.7e12), b = instant(1.7e12, 0.25);
    expect((b.ut1Days - a.ut1Days) * 86400).toBeCloseTo(0.25, 6);
    expect(b.ttSec).toBe(a.ttSec);
    const turn = earthOrientation(b).gast - earthOrientation(a).gast;
    expect(turn / (Math.PI / 180 / 3600)).toBeCloseTo(0.25 * 15 * 1.00273781191135, 4); // arcseconds
  });
});
