import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceTransmission } from '../src/runtime/simulation/sourceTransmission.ts';
import { createObservationEnvironment } from '../src/observation/environment/state.ts';
import {
  createAtmosphereOpticalState,
  PLANET_RADIUS_KM,
} from '../src/science/atmosphere/models/state.ts';
import { compileOpticalAtmosphere } from '../src/science/atmosphere/models/optical.ts';
import { spectralTransmittance } from '../src/science/atmosphere/transport/transmittance.ts';
import { spectralSkySample, xyzToLinearRgb } from '../src/science/photometry/response.ts';
import { spectralDistribution } from '../src/science/radiometry/spectrum.ts';
import type { ObservedRadiator } from '../src/observation/pipeline/model.ts';
import type { ObservationEnvironment } from '../src/observation/environment/state.ts';

function source(mu: number, tilt = 0): ObservedRadiator {
  // Transport needs only a physical center and a spectrum, independently of ephemerides.
  return {
    physicalCenter: { x: Math.sqrt(1 - mu * mu), y: mu, z: 0, frame: 'HOR-EUS', unit: 'AU' },
    spectralIrradiance: spectralDistribution(
      'W m^-2 nm^-1',
      Array.from({ length: 12 }, (_, i) => 1 + i * tilt),
    ),
  } as ObservedRadiator;
}

function reference(r: ObservedRadiator, environment: ObservationEnvironment) {
  const mu =
    r.physicalCenter.y / Math.hypot(r.physicalCenter.x, r.physicalCenter.y, r.physicalCenter.z);
  const spectrum = spectralDistribution('W m^-2 sr^-1 nm^-1', r.spectralIrradiance.values);
  const before = xyzToLinearRgb(spectralSkySample(spectrum).xyz);
  const transmission = spectralTransmittance(
    compileOpticalAtmosphere(environment.atmosphere),
    PLANET_RADIUS_KM + environment.atmosphere.observerAltitudeKm,
    mu,
    256,
  );
  const after = xyzToLinearRgb(
    spectralSkySample(
      spectralDistribution(
        'W m^-2 sr^-1 nm^-1',
        spectrum.values.map((value, i) => value * transmission.values[i]!),
      ),
    ).xyz,
  );
  const cloud = Math.exp(-environment.clouds.opticalDepth / Math.max(0.05, Math.abs(mu)));
  return after.map((value, i) => (Math.max(0, value) / Math.max(1e-30, before[i]!)) * cloud);
}

test('cached source transport equals independent spectral integration at zenith, horizon and below ground', () => {
  for (const altitude of [0, 0.179, 4, 100])
    for (const cloudDepth of [0, 0.4]) {
      const environment = createObservationEnvironment({
        atmosphere: createAtmosphereOpticalState({ observerAltitudeKm: altitude }),
        clouds: { opticalDepth: cloudDepth },
      });
      const cache = createSourceTransmission(environment, 1);
      for (const mu of [-1, -0.01, 0, 0.1, 1])
        for (const tilt of [0, 0.2]) {
          const radiator = source(mu, tilt);
          cache.invalidate(1);
          cache.sample(radiator, 0);
          assert.deepEqual(Array.from(cache.values), reference(radiator, environment));
        }
    }
});

test('1000 render frames reuse a source integration until the observation changes', () => {
  const environment = createObservationEnvironment();
  const cache = createSourceTransmission(environment, 2);
  const radiator = source(0.5);
  for (let frame = 0; frame < 1000; frame++) assert.equal(cache.sample(radiator, 1), 3);
  assert.equal(cache.integrations, 1);
  const storage = cache.values;
  cache.invalidate(2);
  const changed = source(0.01, 0.2);
  cache.sample(changed, 1);
  assert.equal(cache.integrations, 2);
  assert.equal(cache.values, storage);
  assert.deepEqual(Array.from(cache.values.slice(3, 6)), reference(changed, environment));
});

test('same-source environment changes invalidate clouds, optical coefficients and observer altitude', () => {
  const radiator = source(0.1);
  const cache = createSourceTransmission(createObservationEnvironment(), 1);
  cache.sample(radiator, 0);
  for (const altitude of [0.179, 4])
    for (const cloudDepth of [0.4, 0]) {
      const environment = createObservationEnvironment({
        atmosphere: createAtmosphereOpticalState({
          observerAltitudeKm: altitude,
          aerosolOpticalDepth550: 0.35,
        }),
        clouds: { opticalDepth: cloudDepth },
      });
      const previous = cache.revision;
      cache.setEnvironment(environment);
      assert.ok(cache.revision > previous);
      cache.sample(radiator, 0);
      assert.deepEqual(Array.from(cache.values), reference(radiator, environment));
    }
  assert.equal(cache.integrations, 5);
});

test('ground-blocked sources cache zero and growing/reordering the observation invalidates every slot', () => {
  const environment = createObservationEnvironment();
  const cache = createSourceTransmission(environment, 1);
  const blocked = source(-1);
  cache.sample(blocked, 0);
  cache.sample(blocked, 0);
  assert.equal(cache.integrations, 0);
  assert.deepEqual(Array.from(cache.values), [0, 0, 0]);
  cache.invalidate(3);
  const radiators = [source(1), source(0.1), source(0.01)];
  radiators.forEach((r, i) => cache.sample(r, i));
  assert.equal(cache.values.length, 9);
  radiators.reverse();
  cache.invalidate(3);
  radiators.forEach((r, i) => {
    cache.sample(r, i);
    assert.deepEqual(Array.from(cache.values.slice(i * 3, i * 3 + 3)), reference(r, environment));
  });
  assert.equal(cache.integrations, 6);
});
