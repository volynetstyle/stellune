import { expect, it } from 'vitest';
import { observeSky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { DEG, dot } from '../src/astro/vec.ts';
import { lunarReflectance } from '../src/physics/moon.ts';
import { moonDisplayRadius } from '../src/render/display.ts';
import { computeInputs } from '../src/render/inputs.ts';
import { centrePixelAngle } from '../src/render/projection.ts';
import { loadEphemeris } from './helpers.ts';

const site = { latitude: 50.4501, longitude: 30.5234, height: 179 };

it('evaluates retarded positions at decade boundaries with only the requested chunk loaded', async () => {
  for (const year of [1900, 1910, 2000, 2030, 2100]) {
    const ephemeris = loadEphemeris();
    const time = Date.UTC(year, 0, 1);
    await ephemeris.prepare(instant(time).tdbSec);
    const sky = observeSky(ephemeris, site, time);
    for (const obj of [sky.sun, sky.moon, ...sky.planets]) {
      expect(Math.hypot(...obj.direction)).toBeCloseTo(1, 11);
      expect(obj.angularRadius).toBeGreaterThan(0);
    }
  }
});

it('expires lunar shading from the integration epoch in both directions and after a site change', async () => {
  const ephemeris = loadEphemeris();
  const time = Date.UTC(2026, 7, 28);
  await ephemeris.prepare(instant(time).tdbSec);
  const map = { width: 1, height: 1, luminance: new Float32Array([1]) };
  const at = (s: number) => observeSky(ephemeris, site, time + s * 1000);
  const initial = computeInputs(at(0), map);
  const early = computeInputs(at(59), map, computeInputs(at(30), map, initial));
  expect(early.moonPhotometry).toBe(initial.moonPhotometry);
  const next = computeInputs(at(60), map, early);
  expect(next.moonPhotometry).not.toBe(initial.moonPhotometry);
  expect(next.moon.irradiance).toEqual(computeInputs(at(60), map).moon.irradiance);
  const back = computeInputs(at(0), map, computeInputs(at(30), map, next));
  expect(back.moon.irradiance).toEqual(initial.moon.irradiance);
  const moved = observeSky(ephemeris, { ...site, latitude: -35 }, time);
  expect(computeInputs(moved, map, back).moonPhotometry).not.toBe(back.moonPhotometry);
});

it('fades the directly lit crescent to zero at conjunction on either side of the longitude wrap', () => {
  for (const lon of [Math.PI, -Math.PI]) {
    expect(lunarReflectance(Math.PI, lon, 0, 0).every((v) => v === 0)).toBe(true);
    expect(lunarReflectance(Math.PI - 1e-6, lon, 0, 0).every((v) => v > 0 && v < 1e-12)).toBe(true);
  }
});

it('conserves lunar flux and keeps the glare on the bright limb of waxing and waning crescents', async () => {
  const ephemeris = loadEphemeris();
  const map = { width: 1, height: 1, luminance: new Float32Array([1]) };
  for (const day of [6, 12]) {
    const time = Date.UTC(2026, 11, day, day === 6 ? 4 : 15);
    await ephemeris.prepare(instant(time).tdbSec);
    const sky = observeSky(ephemeris, site, time);
    const { moonPhotometry, moonBrightAxis, moon } = computeInputs(sky, map);
    const { glare } = moonPhotometry;
    expect(sky.moon.illuminatedFraction).toBeLessThan(0.2);
    expect(dot(moonBrightAxis, moon.direction)).toBeCloseTo(0, 9);
    expect(dot(moonBrightAxis, sky.sun.direction)).toBeGreaterThan(0);
    expect(glare.reduce((sum, [, , w]) => sum + w, 0)).toBeCloseTo(1, 10);
    expect(glare.reduce((sum, [x, , w]) => sum + x * w, 0)).toBeGreaterThan(0.6);
    expect(moon.angularRadius).toBe(sky.moon.angularRadius);
  }
});

it('holds the naked-eye diameter in wide views and preserves close-ups and eclipses', async () => {
  const ephemeris = loadEphemeris();
  const time = Date.UTC(2026, 7, 28, 22);
  await ephemeris.prepare(instant(time).tdbSec);
  const sky = observeSky(ephemeris, site, time);
  const alpha = sky.moon.angularRadius;
  for (const height of [360, 720, 1080]) {
    for (const fov of [30, 70, 100, 150].map(d => d * DEG)) {
      const diameter = 2 * moonDisplayRadius(sky, fov, height) / centrePixelAngle(fov, height);
      expect(diameter).toBeCloseTo(2 * alpha / DEG / 0.0213, 1);
      expect(moonDisplayRadius({ moon: sky.moon, sun: sky.moon }, fov, height)).toBe(alpha);
      const setting: typeof sky.moon = { ...sky.moon, direction: [0, 1, 0] };
      expect(moonDisplayRadius({ moon: setting, sun: sky.sun }, fov, height)).toBe(alpha);
    }
    expect(moonDisplayRadius(sky, 3 * DEG, height)).toBe(alpha);
  }
});
