import test from 'node:test';
import assert from 'node:assert/strict';
import { createSurfacePhotometry } from '../src/science/planetary/surfacePhotometry.ts';
import { earthshineIrradiance } from '../src/science/planetary/earthshine.ts';
import {
  clearSkyOpticalDepth,
  daylightChromaticity,
} from '../src/science/atmosphere/models/daylight.ts';
import { atmosphericRgbTransmission } from '../src/science/atmosphere/models/empirical.ts';
import { sphereMayOcclude, sphereOcclusion } from '../src/science/geometry/occlusion.ts';
import { observe } from '../src/observation/pipeline/model.ts';

test('clear-sky shader optical depths agree with the CPU reference', () => {
  const tau = clearSkyOpticalDepth(0),
    transmission = atmosphericRgbTransmission(90);
  tau.forEach((value, i) =>
    assert.ok(Math.abs(Math.exp(-value * 0.9997119918558381) - transmission[i]!) < 1e-12),
  );
  assert.ok(tau[0] < tau[1] && tau[1] < tau[2]);
  assert.ok(clearSkyOpticalDepth(3000)[1] < tau[1]);
});

test('earthshine follows Earth phase and inverse square distance', () => {
  const full = earthshineIrradiance(157, 6371, 384400, 1);
  assert.ok(full > 0.008 && full < 0.01);
  assert.equal(earthshineIrradiance(157, 6371, 768800, 1), full / 4);
  assert.ok(earthshineIrradiance(157, 6371, 384400, -1) < 1e-16);
  assert.ok(earthshineIrradiance(157, 6371, 384400, 0) < full);
});

test('Lambert and emissive discs retain analytic integrated irradiance', () => {
  const lambert = createSurfacePhotometry('lambert', 1);
  assert.ok(Math.abs(lambert.sample({ x: 0, y: 0, z: 1 }, 0, null).average - 2 / 3) < 1e-12);
  assert.ok(
    Math.abs(lambert.sample({ x: 1, y: 0, z: 0 }, 0, null).average - 2 / (3 * Math.PI)) < 1e-12,
  );
  const sun = createSurfacePhotometry('emissive', 1);
  assert.ok(Math.abs(sun.sample({ x: 0, y: 0, z: 1 }, 0, null).average - (1 - 0.35 / 3)) < 1e-12);
});

test('lunar normalization reuses phase samples and invalidates texture/pole changes', () => {
  const lunar = createSurfacePhotometry('lommel-seeliger', 1),
    light = { x: 0, y: 0, z: 1 };
  assert.equal(lunar.sample(light, 0, null).average, 0.5);
  for (let i = 0; i < 1000; i++) lunar.sample(light, 0, null);
  assert.equal(lunar.stats.integrations, 1);
  const pixels = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(128) };
  assert.ok(lunar.sample(light, 0, pixels).average < 0.5);
  assert.equal(lunar.stats.textureProjections, 1);
  lunar.sample(light, 0.1, pixels);
  assert.equal(lunar.stats.textureProjections, 2);
  lunar.sample({ x: 1, y: 0, z: 0 }, 0.1, pixels);
  assert.equal(lunar.stats.integrations, 4);
});

test('cached lunar normalization stays within 0.1% of exact resampling during playback', () => {
  const cached = createSurfacePhotometry('lommel-seeliger', 1);
  for (const phase of [0, 30, 90, 150, 175])
    for (let i = 0; i < 100; i++) {
      const alpha = ((phase + i * 0.00005) * Math.PI) / 180,
        light = { x: Math.sin(alpha), y: 0, z: Math.cos(alpha) };
      const exact = createSurfacePhotometry('lommel-seeliger', 1).sample(light, 0, null).average;
      assert.ok(Math.abs(cached.sample(light, 0, null).average / exact - 1) < 0.001);
    }
});

test('eclipse broad phase retains partial and total occlusion over finite lunar surfaces', () => {
  const location = { name: 'Dallas', latitude: 32.7767, longitude: -96.797, elevation: 130 };
  for (const hour of [16, 17, 18, 19, 20])
    for (let minute = 0; minute < 60; minute += 5) {
      const frame = observe(
        new Date(`2024-04-08T${hour}:${String(minute).padStart(2, '0')}:00Z`),
        location,
        false,
      );
      const sun = frame.radiators[0]!,
        moon = sun.occluders[0]!;
      if (frame.solarVisibility < 1)
        assert.equal(
          sphereMayOcclude(
            { x: 0, y: 0, z: 0 },
            { center: sun.physicalCenter, radius: sun.shape.radiusAu },
            moon,
          ),
          true,
        );
    }
  const source = { center: { x: 0, y: 0, z: 100 }, radius: 1 },
    blocker = { center: { x: 1.1, y: 0, z: 50 }, radius: 0.4 };
  assert.equal(sphereOcclusion({ x: 0, y: 0, z: 0 }, source, blocker).sunlightVisibleFraction, 1);
  assert.equal(sphereMayOcclude({ x: 0, y: 0, z: 0 }, source, blocker, 1), true);
  assert.equal(
    sphereMayOcclude(
      { x: 0, y: 0, z: 0 },
      source,
      { center: { x: 30, y: 0, z: 50 }, radius: 0.4 },
      1,
    ),
    false,
  );
});

test('daylight chromaticity coefficients stay finite at poles and the solar horizon', () => {
  for (const altitude of [-1, 0, 0.01, 0.5, 1]) {
    const fit = daylightChromaticity(altitude);
    assert.ok([...fit.x, ...fit.y, ...fit.e, ...fit.scale].every(Number.isFinite));
  }
});
