// Differential tests against reality: JPL Horizons for every body this sky draws, IERS for the Earth's rotation.
// The fixture is fetched by tools/references/horizons.mts; nothing here depends on how this code computes things.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { horizontal, localEarthRadius, type Site } from '../src/astro/earth.ts';
import { observeSky, type Sky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { CLEAR_SKY } from '../src/physics/atmosphere.ts';
import { lunarReflectance } from '../src/physics/moon.ts';
import { refractionTable } from '../src/physics/refraction.ts';
import { solarIrradiance, V0_IRRADIANCE } from '../src/physics/sources.ts';
import { CIE_Y } from '../src/physics/spectralData.ts';
import { loadEphemeris, projectPath, separationArcsec } from './helpers.ts';

interface Body { azimuthDeg: number; elevationDeg: number; magnitude: number | null; illuminatedPercent: number; diameterArcsec: number; rangeAu: number }
interface Sample { utc: string; earthRotation: { dut1: number; xpArcsec: number; ypArcsec: number; predicted: boolean }; bodies: Record<string, Body>; lastHours: number }
const fixture = JSON.parse(readFileSync(projectPath('tests/fixtures/horizons.json'), 'utf8')) as {
  sites: Record<string, { site: { latitudeDeg: number; longitudeDeg: number; heightKm: number }; samples: Sample[] }>;
  sunrise: { utc: string; airlessElevationDeg: number; refractedElevationDeg: number }[];
};

const DEG = Math.PI / 180, AU_KM = 149597870.7;
const PLANETS = ['mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];
const ySum = CIE_Y.reduce((a, b) => a + b, 0);
const vMagnitude = (e: readonly number[]) => -2.5 * Math.log10(e.reduce((s, v, i) => s + v * CIE_Y[i]!, 0) / ySum / V0_IRRADIANCE);

const ephemeris = loadEphemeris();
const SIDEREAL_PER_SOLAR = 1.00273781191135;

const BODIES = ['sun', 'moon', ...PLANETS];
const bodyOf = (sky: Sky, name: string) => name === 'sun' ? sky.sun : name === 'moon' ? sky.moon : sky.planets.find((p) => p.name === name)!;

async function observe(site: Site, sample: Sample, dut1: number) {
  const utcMs = Date.parse(sample.utc);
  await ephemeris.prepare(instant(utcMs).tdbSec);
  return observeSky(ephemeris, site, utcMs, { dut1 });
}
const separation = (sky: Sky, sample: Sample, name: string) => {
  const h = horizontal(bodyOf(sky, name).direction), ref = sample.bodies[name]!;
  return separationArcsec(h.azimuth / DEG, h.elevation / DEG, ref.azimuthDeg, ref.elevationDeg);
};

/**
 * Horizons turns the Earth its own way: it applies polar motion as a turn of the local meridian only,
 * Δλ = (xp sin λ + yp cos λ) tan φ, not as the IERS tilt of the zenith, and it uses its own UT1 prediction for future
 * dates. So the Earth's rotation angle (one number, UT1) is fitted to Horizons' nine bodies at each instant, and the
 * other seventeen coordinates test everything else: precession, nutation, ephemeris, light time, deflection,
 * aberration, parallax. The fitted UT1 is held to IERS below; the full IERS polar motion is checked against ERFA.
 */
const fitted = new Map<Sample, { dut1: number; sky: Sky }>();
async function skyAt(site: Site, sample: Sample): Promise<Sky> {
  const cached = fitted.get(sample);
  if (cached) return cached.sky;
  const cost = async (dut1: number) => {
    const sky = await observe(site, sample, dut1);
    return { dut1, sky, worst: Math.max(...BODIES.map((n) => separation(sky, sample, n))) };
  };
  let best = await cost(sample.earthRotation.dut1);
  for (const step of [0.02, 0.004, 0.0008, 0.00016]) {
    for (let k = -6; k <= 6; k++) {
      const c = await cost(best.dut1 + k * step);
      if (c.worst < best.worst) best = c;
    }
  }
  fitted.set(sample, best);
  return best.sky;
}
const siteOf = (s: { latitudeDeg: number; longitudeDeg: number; heightKm: number }): Site =>
  ({ latitude: s.latitudeDeg, longitude: s.longitudeDeg, height: s.heightKm * 1000 });

/** Worst value of f over every site and sample, with where it happened. */
async function worst(f: (sky: Sky, sample: Sample, site: string) => number | undefined) {
  let value = 0, at = '';
  for (const [name, { site, samples }] of Object.entries(fixture.sites)) {
    for (const sample of samples) {
      const v = f(await skyAt(siteOf(site), sample), sample, name);
      if (v !== undefined && Math.abs(v) > Math.abs(value)) { value = v; at = `${name} ${sample.utc}`; }
    }
  }
  return { value, at };
}

describe('Earth rotation against IERS and Horizons', () => {
  it("Horizons' Earth rotation is IERS UT1 plus the meridian turn of polar motion, within 5 ms (past instants)", async () => {
    let worstMs = 0, at = '';
    for (const [name, { site, samples }] of Object.entries(fixture.sites)) {
      for (const sample of samples.filter((s) => !s.earthRotation.predicted)) {
        await skyAt(siteOf(site), sample);
        const { dut1, xpArcsec: xp, ypArcsec: yp } = sample.earthRotation;
        const meridianTurn = ((xp * Math.sin(site.longitudeDeg * DEG) + yp * Math.cos(site.longitudeDeg * DEG)) * Math.tan(site.latitudeDeg * DEG)) / 15;
        const ms = (fitted.get(sample)!.dut1 - dut1 - meridianTurn / 1.00273781191135) * 1000;
        if (Math.abs(ms) > Math.abs(worstMs)) { worstMs = ms; at = `${name} ${sample.utc}`; }
      }
    }
    // 5 ms of UT1 is 0.08″ of rotation at the equator.
    console.log(`UT1: worst ${worstMs.toFixed(2)} ms from IERS (${at})`);
    expect(Math.abs(worstMs)).toBeLessThan(5);
  });
});

describe('apparent places against JPL Horizons (airless, topocentric)', () => {
  for (const body of BODIES) {
    it(`${body}: direction within 0.1″`, async () => {
      const r = await worst((sky, sample) => separation(sky, sample, body));
      console.log(`${body} direction: worst ${r.value.toFixed(3)}″ (${r.at})`);
      expect(r.value).toBeLessThan(0.1);
    });
  }

  for (const body of BODIES) {
    it(`${body}: distance, angular diameter and phase`, async () => {
      const range = await worst((sky, s) => bodyOf(sky, body).distanceKm / AU_KM / s.bodies[body]!.rangeAu - 1);
      const diameter = await worst((sky, s) => (2 * bodyOf(sky, body).angularRadius) / DEG * 3600 / s.bodies[body]!.diameterArcsec - 1);
      const phase = await worst((sky, s) => body === 'sun' ? 0 : 100 * bodyOf(sky, body).illuminatedFraction - s.bodies[body]!.illuminatedPercent);
      console.log(`${body}: range ${range.value.toExponential(2)}, diameter ${diameter.value.toExponential(2)}, phase ${phase.value.toFixed(4)} % (${range.at})`);
      // DE440s has the barycentres of the outer planet systems; Horizons gives planet centres (satellite ephemerides):
      // up to ~1000 km at Uranus, 0.07″ of direction (covered above).
      expect(Math.abs(range.value)).toBeLessThan(5e-7);
      expect(Math.abs(diameter.value)).toBeLessThan(5e-4);
      expect(Math.abs(phase.value)).toBeLessThan(0.01);
    });
  }
});

describe('brightness against JPL Horizons', () => {
  for (const planet of PLANETS) {
    // Mars: Mallama & Hilton's tabulated corrections for orbital and sub-Earth longitude (±0.1 mag) are not applied.
    const tolerance = planet === 'mars' ? 0.12 : 0.05;
    it(`${planet}: Mallama & Hilton magnitude within ${tolerance} mag`, async () => {
      const r = await worst((sky, s) => (bodyOf(sky, planet) as Sky['planets'][number]).magnitude - s.bodies[planet]!.magnitude!);
      console.log(`${planet} magnitude: worst ${r.value.toFixed(3)} (${r.at})`);
      expect(Math.abs(r.value)).toBeLessThan(tolerance);
    });
  }
  it('Sun: V from the solar spectrum within 0.03 mag', async () => {
    const r = await worst((sky, s) => vMagnitude(solarIrradiance(sky.sun.distanceKm / AU_KM)) - s.bodies.sun!.magnitude!);
    console.log(`Sun V: worst ${r.value.toFixed(3)} (${r.at})`);
    expect(Math.abs(r.value)).toBeLessThan(0.03);
  });
  it('Moon: ROLO V within 0.1 mag of the Horizons (Allen) curve, phase 10°–150°', async () => {
    const r = await worst((sky, s) => {
      const g = sky.moon.phaseAngle;
      if (g < 10 * DEG || g > 150 * DEG) return undefined;
      const a = lunarReflectance(g, 0, 0, 0);
      const alpha = sky.moon.angularRadius;
      const e = solarIrradiance(sky.moon.sunDistanceAu).map((v, b) => v * a[b]! * alpha * alpha);
      return vMagnitude(e) - s.bodies.moon!.magnitude!;
    });
    console.log(`Moon V: worst ${r.value.toFixed(3)} (${r.at})`);
    expect(Math.abs(r.value)).toBeLessThan(0.1);
  });
});

describe('refraction against Horizons at sunrise (Kyiv)', () => {
  it('apparent elevation of the rising Sun', () => {
    const site = fixture.sites.kyiv!.site;
    const table = refractionTable(CLEAR_SKY, localEarthRadius(site.latitudeDeg * DEG), site.heightKm);
    let worstHorizon = 0, worstAbove = 0;
    for (const s of fixture.sunrise) {
      if (s.refractedElevationDeg < -0.3) continue;
      const ours = table.apparentOf(s.airlessElevationDeg * DEG) / DEG;
      const theirs = s.refractedElevationDeg;
      const refraction = (theirs - s.airlessElevationDeg) * 60;
      const error = (ours - theirs) * 60;
      // Relative to the refraction itself: Horizons uses one standard atmosphere, ours is the site's column.
      if (theirs < 2) worstHorizon = Math.max(worstHorizon, Math.abs(error) / refraction);
      else worstAbove = Math.max(worstAbove, Math.abs(error) / refraction);
    }
    console.log(`refraction: worst ${(worstHorizon * 100).toFixed(1)} % below 2°, ${(worstAbove * 100).toFixed(1)} % above`);
    expect(worstHorizon).toBeLessThan(0.08);
    expect(worstAbove).toBeLessThan(0.05);
  });
});
