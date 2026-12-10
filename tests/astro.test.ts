import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { horizontal } from '../src/astro/earth.ts';
import { observeSky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { loadEphemeris, projectPath, separationArcsec } from './helpers.ts';

interface Sample { utcMs: number; moon: Record<string, number>; sun: Record<string, number> }
const fixture = JSON.parse(readFileSync(projectPath('tests/fixtures/horizons-reflexworld-2026.json'), 'utf8')) as {
  sites: Record<string, { site: { latitudeDeg: number; longitudeDeg: number; heightKm: number }; samples: Sample[] }>;
};

describe('time scales', () => {
  it('follows the leap-second table', () => {
    const t = instant(Date.UTC(2026, 0, 1));
    expect(t.ttSec - (Date.UTC(2026, 0, 1) - Date.UTC(2000, 0, 1, 12)) / 1000).toBeCloseTo(37 + 32.184, 6);
    expect(Math.abs(t.tdbSec - t.ttSec)).toBeLessThan(0.0017);
  });
  it('is a function of the instant only', () => {
    expect(instant(1.7e12 + 0.5).ttSec - instant(1.7e12).ttSec).toBeCloseTo(0.0005, 6);
  });
});

describe('apparent places against JPL Horizons (airless, topocentric)', async () => {
  const ephemeris = loadEphemeris();
  for (const [name, { site, samples }] of Object.entries(fixture.sites)) {
    it(`${name}: Sun and Moon positions, sizes and phase`, async () => {
      let worstSun = 0, worstMoon = 0, worstSize = 0, worstPhase = 0;
      for (const s of samples) {
        const sky = await (async () => {
          await ephemeris.prepare(instant(s.utcMs).tdbSec);
          return observeSky(ephemeris, { latitude: site.latitudeDeg, longitude: site.longitudeDeg, height: site.heightKm * 1000 }, s.utcMs);
        })();
        const sun = horizontal(sky.sun.direction), moon = horizontal(sky.moon.direction);
        const deg = 180 / Math.PI;
        worstSun = Math.max(worstSun, separationArcsec(sun.azimuth * deg, sun.elevation * deg, s.sun.azimuthDeg!, s.sun.elevationDeg!));
        worstMoon = Math.max(worstMoon, separationArcsec(moon.azimuth * deg, moon.elevation * deg, s.moon.azimuthDeg!, s.moon.elevationDeg!));
        worstSize = Math.max(worstSize, Math.abs(2 * sky.moon.angularRadius * deg * 3600 - s.moon.diameterArcsec!));
        worstPhase = Math.max(worstPhase, Math.abs(100 * sky.moon.illuminatedFraction - s.moon.illuminatedPercent!));
      }
      // UT1 is taken as UTC (|DUT1| < 0.9 s, up to 13.5″ of Earth rotation); the rest is sub-arcsecond.
      expect(worstSun).toBeLessThan(15);
      expect(worstMoon).toBeLessThan(15);
      expect(worstSize).toBeLessThan(0.5);
      expect(worstPhase).toBeLessThan(0.01);
      console.log(`${name}: Sun ${worstSun.toFixed(2)}″, Moon ${worstMoon.toFixed(2)}″, Moon diameter ${worstSize.toFixed(3)}″, phase ${worstPhase.toFixed(4)} %`);
    });
  }
});
