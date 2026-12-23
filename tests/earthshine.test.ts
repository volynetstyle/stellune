// Earthshine's opposition surge. The reference integrates moon.oppositionSurge over the lit Earth in three
// dimensions, from the vectors of the sky; the table of earthshine.ts is judged against it at 1%.
import { describe, expect, it } from 'vitest';
import { NAIF } from '../src/astro/ephemeris.ts';
import { observeSky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { add, angle, cross, DEG, dot, norm, scale, sub, unit, type Vec3 } from '../src/astro/vec.ts';
import {
  EARTH_MEAN_RADIUS_KM as R,
  earthshineGeometry,
  earthshineSurge,
  effectiveEarthshine,
  lambertMoments,
} from '../src/physics/earthshine.ts';
import { oppositionSurge } from '../src/physics/moon.ts';
import { loadEphemeris } from './helpers.ts';

const ephemeris = loadEphemeris();
const GATE = 0.01;
const AU = 149597870.7;

/** Geocentric vectors, km. Midpoints over the lit Earth in longitude and latitude, the Sun on the equator. */
function reference(moon: Vec3, sun: Vec3, observer: Vec3, n = 60) {
  const m = unit(moon),
    s = unit(sun);
  const north = unit(cross(m, s)),
    east = cross(north, m); // toward the Sun
  const p = angle(m, s),
    toObserver = sub(observer, moon);
  let sum = 0,
    light = 0;
  for (let i = 0; i < n; i++) {
    const f = p - Math.PI / 2 + ((i + 0.5) / n) * (Math.PI - p);
    for (let j = 0; j < n; j++) {
      const t = ((j + 0.5) / n - 0.5) * Math.PI;
      const normal = add(
        scale(add(scale(m, Math.cos(f)), scale(east, Math.sin(f))), Math.cos(t)),
        scale(north, Math.sin(t)),
      );
      const w = dot(normal, m) * dot(normal, s) * Math.cos(t);
      sum += w * oppositionSurge(angle(sub(scale(normal, R), moon), toObserver));
      light += w;
    }
  }
  return sum / light;
}

describe('earthshine', () => {
  it('has the closed-form moments of a lit Lambert sphere', () => {
    expect(lambertMoments(0).centroid).toBeCloseTo(0, 12);
    expect(lambertMoments(0).spread).toBeCloseTo(0.4, 12); // ⟨x² + y²⟩ under cos² θ dΩ
    for (const deg of [30, 90, 150]) {
      const p = deg * DEG,
        n = 400;
      let w0 = 0,
        w1 = 0,
        w2 = 0;
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const f = p - Math.PI / 2 + ((i + 0.5) / n) * (Math.PI - p),
            t = ((j + 0.5) / n - 0.5) * Math.PI;
          const w = Math.cos(f) * Math.cos(f - p) * Math.cos(t) ** 3,
            x = Math.cos(t) * Math.sin(f);
          w0 += w;
          w1 += w * x;
          w2 += w * (x * x + Math.sin(t) ** 2);
        }
      const { centroid, spread } = lambertMoments(p);
      expect(centroid).toBeCloseTo(w1 / w0, 4);
      expect(spread).toBeCloseTo(w2 / w0 - (w1 / w0) ** 2, 4);
    }
  });

  it('puts the observer on the Earth seen from the Moon', () => {
    const g = earthshineGeometry([384_400, 0, 0], [0, AU, 0], [0, R / 2, R / 4]);
    expect(g.phaseAngle).toBeCloseTo(Math.PI / 2, 12);
    expect(g.sunward).toBeCloseTo(0.5, 12);
    expect(g.across).toBeCloseTo(0.25, 12);
  });

  it('matches the surge integrated over the Earth within 1%', () => {
    let worst = 0;
    for (const d of [361_000, 384_400, 402_000])
      for (const deg of [3, 47, 92, 128, 163])
        for (const r of [0, 0.6, 1])
          for (const az of r ? [20, 100, 175] : [0]) {
            const y = r * Math.cos(az * DEG) * R,
              z = r * Math.sin(az * DEG) * R;
            const moon: Vec3 = [d, 0, 0],
              sun: Vec3 = [AU * Math.cos(deg * DEG), AU * Math.sin(deg * DEG), 0],
              observer: Vec3 = [Math.sqrt(Math.max(0, R * R - y * y - z * z)), y, z];
            const k = earthshineSurge(earthshineGeometry(moon, sun, observer));
            worst = Math.max(worst, Math.abs(Math.log(k / reference(moon, sun, observer))));
          }
    expect(worst).toBeLessThan(GATE);
  });

  it('matches it through a month of the real sky', async () => {
    const site = { latitude: 50.4501, longitude: 30.5234, height: 179 };
    const start = Date.UTC(2026, 2, 19);
    await ephemeris.prepare(instant(start).tdbSec);
    let compared = 0;
    // 2.8 days apart, so the hour changes too.
    for (let i = 0; i < 11; i++) {
      const sky = observeSky(ephemeris, site, start + i * 2.8 * 86_400_000);
      if (sky.earthshine.phaseAngle > 170 * DEG) continue;
      const t = sky.instant.tdbSec,
        observer = sky.frame.geocentricPosition;
      const earth = sub(sky.observer.position, observer);
      const moon = sub(ephemeris.chunk(t).positionInto(NAIF.moon, t, [0, 0, 0]), earth);
      expect(sky.earthshine.distanceKm).toBeCloseTo(norm(moon), 3);
      const k = reference(moon, sub(sky.observer.sun, earth), observer);
      expect(Math.abs(Math.log(earthshineSurge(sky.earthshine) / k))).toBeLessThan(GATE);
      compared++;
    }
    expect(compared).toBeGreaterThan(8);
  });

  it('is finite for a full Earth and dark for a new one', () => {
    const full = earthshineSurge(earthshineGeometry([384_400, 0, 0], [AU, 0, 0], [0, 0, 0]));
    expect(full).toBeGreaterThan(1.08);
    expect(full).toBeLessThan(1.174);
    for (const v of effectiveEarthshine(earthshineGeometry([384_400, 0, 0], [-AU, 0, 0], [0, R, 0])))
      expect(v).toBeCloseTo(0, 15);
  });
});
