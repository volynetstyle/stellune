import test from 'node:test';
import assert from 'node:assert/strict';
import { Body } from 'astronomy-engine';
import { observe } from '../src/observation/pipeline/model.ts';
import { createObservationSampler } from '../src/runtime/simulation/sampler.ts';
import { LOCATIONS } from '../src/science/astronomy/ephemeris.ts';
import { sphereOcclusion } from '../src/science/geometry/occlusion.ts';

const dallas = { name: 'Dallas', latitude: 32.7767, longitude: -96.797, elevation: 131 };
const lunarEpoch = new Date('2025-03-14T06:59:00Z');

test('cached ephemerides retain smooth orientation within a simulated second', () => {
  const sample = createObservationSampler();
  const start = new Date('2026-10-24T14:50:00Z');
  const first = sample(start, LOCATIONS[0]!, false);
  const next = sample(new Date(start.getTime() + 500), LOCATIONS[0]!, false);
  assert.equal(first.radiators[1]!.geometry.ra, next.radiators[1]!.geometry.ra);
  assert.notEqual(first.radiators[1]!.geometry.azimuth, next.radiators[1]!.geometry.azimuth);
  assert.notDeepEqual(first.equatorialToLocal, next.equatorialToLocal);
  const exact = observe(next.date, LOCATIONS[0]!, false);
  for (let i = 0; i < next.radiators.length; i++) {
    assert.ok(
      Math.abs(next.radiators[i]!.geometry.altitude - exact.radiators[i]!.geometry.altitude) <
        0.001,
    );
  }
});

test('ephemerides refresh on forward/reverse steps and observer changes', () => {
  const sample = createObservationSampler();
  const start = new Date('2026-10-24T14:50:00Z');
  sample(start, LOCATIONS[0]!, false);
  for (const offset of [1000, -1000, 86400000]) {
    const date = new Date(start.getTime() + offset);
    assert.deepEqual(sample(date, LOCATIONS[0]!, false), observe(date, LOCATIONS[0]!, false));
  }
  sample(start, LOCATIONS[0]!, false);
  assert.deepEqual(sample(start, LOCATIONS[5]!, true), observe(start, LOCATIONS[5]!, true));
});

test('observed radiators retain physical shape and finite unit directions', () => {
  const frame = observe(new Date('2026-10-03T21:00:00Z'), LOCATIONS[0]!, true);
  assert.equal(frame.radiators.length, 9);
  for (const radiator of frame.radiators) {
    const direction = radiator.direction;
    assert.ok(Math.abs(Math.hypot(direction.x, direction.y, direction.z) - 1) < 1e-12);
    assert.ok(Number.isFinite(radiator.irradiance) && radiator.irradiance > 0);
    assert.ok(Number.isFinite(radiator.shape.radiusAu) && radiator.shape.radiusAu > 0);
    assert.ok(radiator.visibility >= 0 && radiator.visibility <= 1);
  }
  assert.equal(frame.radiators[0]!.shape.surface, 'emissive');
  assert.equal(frame.radiators[1]!.shape.surface, 'lommel-seeliger');
});

test('refraction changes apparent directions without changing physical light geometry', () => {
  const date = new Date('2026-10-03T16:00:00Z');
  const vacuum = observe(date, LOCATIONS[0]!, false);
  const refracted = observe(date, LOCATIONS[0]!, true);
  for (let i = 0; i < vacuum.radiators.length; i++) {
    assert.deepEqual(refracted.radiators[i]!.physicalCenter, vacuum.radiators[i]!.physicalCenter);
    assert.equal(refracted.radiators[i]!.irradiance, vacuum.radiators[i]!.irradiance);
  }
  assert.equal(refracted.solarVisibility, vacuum.solarVisibility);
});

test('Dallas 2024 total solar eclipse suppresses the Sun through generic Moon visibility', () => {
  // NASA totality in Dallas was13:40–13:44CDT (18:40–18:44UTC):
  // https://science.nasa.gov/eclipses/future-eclipses/eclipse-2024/telescope-feeds/
  const total = observe(new Date('2024-04-08T18:42:00Z'), dallas, false);
  assert.equal(total.solarVisibility, 0);
  const sun = total.radiators.find((radiator) => radiator.geometry.id === Body.Sun)!;
  assert.equal(sun.visibility, total.solarVisibility);
  assert.equal(sun.occluders.length, 1);
  const before = observe(new Date('2024-04-08T16:00:00Z'), dallas, false);
  assert.equal(before.solarVisibility, 1);
});

test('the observed Moon uses Earth visibility at the March 2025 total lunar eclipse', () => {
  const frame = observe(lunarEpoch, LOCATIONS[0]!, false);
  const moon = frame.radiators.find((radiator) => radiator.geometry.id === Body.Moon)!;
  assert.equal(moon.occluders.length, 1);
  assert.equal(moon.visibility, 0);
  const geometry = sphereOcclusion(moon.physicalCenter, moon.incomingLight, moon.occluders[0]!);
  assert.equal(geometry.sunlightVisibleFraction, moon.visibility);
});
