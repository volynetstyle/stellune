import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  importAtmosphereFile,
  OZONE_MOLECULES_PER_KG,
} from '../src/engine/observation/data/adapters.ts';
import { OfflineAtmosphereProvider } from '../src/engine/observation/data/provider.ts';
import { reconstructOpticalAtmosphere } from '../src/engine/observation/data/reconstruction.ts';
import {
  interpolateObservationTime,
  interpolateObservationSpace,
  selectNearestObservation,
} from '../src/engine/observation/data/interpolation.ts';
import { compileOpticalAtmosphere } from '../src/engine/observation/atmosphere/optical.ts';
import { spectralTransmittance } from '../src/engine/observation/atmosphere/transmittance.ts';
import { PLANET_RADIUS_KM } from '../src/engine/observation/atmosphere/state.ts';

const fixture = (name: string) =>
  readFile(new URL(`./fixtures/atmosphere/${name}.synthetic.json`, import.meta.url), 'utf8');
const camsText = await fixture('cams'),
  era5Text = await fixture('era5'),
  measurementText = await fixture('measurement');

test('synthetic CAMS export preserves provenance and canonical column units', () => {
  const observations = importAtmosphereFile(camsText),
    first = observations[0]!;
  assert.equal(first.provenance.synthetic, true);
  assert.equal(first.provenance.source, 'cams');
  assert.equal(first.provenance.dataset, 'synthetic-cams-export-for-regression');
  assert.equal(first.provenance.validTimeUtc, '2026-10-06T00:00:00.000Z');
  assert.equal(first.provenance.referenceTimeUtc, '2026-10-06T00:00:00.000Z');
  assert.equal(first.provenance.originalVariables['gtco3']!.unit, 'kg m^-2');
  assert.equal(first.provenance.gridCell!['i'], 20);
  assert.equal(first.ozoneColumnMoleculesM2, 0.006 * OZONE_MOLECULES_PER_KG);
  assert.equal(first.aerosolOpticalDepth!.find((band) => band.wavelengthNm === 550)!.value, 0.2);
  assert.ok(Object.isFrozen(first.provenance.originalVariables['sp']));
  const reconstruction = reconstructOpticalAtmosphere(first, 0);
  assert.ok(Math.abs(reconstruction.state.aerosolAngstromExponent - 1) < 1e-12);
  assert.equal(reconstruction.state.aerosolOpticalDepth550, 0.2);
  assert.equal(reconstruction.state.surfacePressurePa, 101325);
});

test('synthetic ERA5 normalizes hPa, Celsius, DU, time offsets and 0..360 longitude', () => {
  const observation = importAtmosphereFile(era5Text)[0]!;
  assert.equal(observation.surfacePressurePa, 90000);
  assert.equal(observation.surfaceTemperatureK, 288.15);
  assert.equal(observation.ozoneColumnMoleculesM2, 300 * 2.687e20);
  assert.equal(observation.precipitableWaterKgM2, 12);
  assert.equal(observation.provenance.location.longitudeDegrees, -10);
  assert.equal(observation.provenance.validTimeUtc, '2026-10-06T00:00:00.000Z');
  assert.equal(observation.provenance.referenceTimeUtc, null);
  assert.equal(observation.aerosolOpticalDepth, undefined);
  const result = reconstructOpticalAtmosphere(observation, 1);
  assert.ok(result.state.surfacePressurePa > 90000);
  const H = (result.state.surfaceTemperatureK * 287.05) / 9.80665 / 1000;
  assert.ok(Math.abs(result.state.surfacePressurePa * Math.exp(-1 / H) - 90000) < 1e-8);
  assert.ok(result.assumptions.some((text) => text.includes('AOD')));
  assert.ok(result.assumptions.some((text) => text.includes('water absorption')));
});

test('synthetic station data use the same reconstruction as model products', () => {
  const observation = importAtmosphereFile(measurementText)[0]!;
  assert.equal(observation.relativeHumidityFraction, 0.65);
  const result = reconstructOpticalAtmosphere(observation, 0);
  assert.equal(result.state.ozoneDobsonUnits, 300);
  assert.equal(result.state.aerosolOpticalDepth550, 0.1);
  assert.ok(result.assumptions.some((text) => text.includes('Single-band')));
  assert.ok(
    !Object.keys(result.state).some((key) => /cams|era5|forecast|source|dataset/i.test(key)),
  );
});

test('offline import rejects unspecified units, provenance, invalid fields and duplicate records', () => {
  const original = JSON.parse(camsText);
  for (const mutate of [
    (file: typeof original) => {
      delete file.synthetic;
    },
    (file: typeof original) => {
      file.variables.sp.unit = 'psi';
    },
    (file: typeof original) => {
      file.records[0].validTimeUtc = '2026-10-06T00:00:00';
    },
    (file: typeof original) => {
      file.records[0].values.aod550 = -1;
    },
    (file: typeof original) => {
      file.records[0].latitudeDegrees = 91;
    },
    (file: typeof original) => {
      delete file.variables.sp;
    },
    (file: typeof original) => {
      file.records[1].id = file.records[0].id;
    },
  ]) {
    const file = structuredClone(original);
    mutate(file);
    assert.throws(() => importAtmosphereFile(JSON.stringify(file)), RangeError);
  }
});

test('time interpolation is bracketed, keeps synthetic status and does not mix forecast cycles', () => {
  const [before, after] = importAtmosphereFile(camsText);
  const middle = interpolateObservationTime(before!, after!, '2026-10-06T01:30:00Z');
  assert.equal(
    middle.observation.aerosolOpticalDepth!.find((band) => band.wavelengthNm === 550)!.value,
    0.30000000000000004,
  );
  assert.equal(middle.observation.surfaceTemperatureK, 289.15);
  assert.equal(middle.observation.provenance.synthetic, true);
  assert.deepEqual(
    middle.support.map((support) => support.weight),
    [0.5, 0.5],
  );
  assert.equal(middle.support[0]!.observation, before);
  assert.throws(
    () => interpolateObservationTime(before!, after!, '2026-10-05T23:00:00Z'),
    RangeError,
  );
  assert.throws(
    () =>
      interpolateObservationTime(
        before!,
        {
          ...after!,
          provenance: { ...after!.provenance, referenceTimeUtc: '2026-10-05T12:00:00.000Z' },
        },
        '2026-10-06T01:30:00Z',
      ),
    RangeError,
  );
});

test('space interpolation keeps all source weights and rejects different pressure reference surfaces', () => {
  const first = importAtmosphereFile(camsText)[0]!;
  const second = {
    ...first,
    id: 'synthetic-other-cell',
    surfaceTemperatureK: 300,
    provenance: {
      ...first.provenance,
      location: { ...first.provenance.location, longitudeDegrees: 31 },
      gridCell: { i: 21, j: 40 },
    },
  };
  const blended = interpolateObservationSpace([first, second], [0.25, 0.75], 50.4, 30.875);
  assert.equal(blended.observation.surfaceTemperatureK, 297.0375);
  assert.equal(blended.observation.provenance.gridCell, null);
  assert.equal(blended.support.length, 2);
  assert.throws(() => interpolateObservationSpace([first, second], [1, 1], 50, 30), RangeError);
  assert.throws(
    () =>
      interpolateObservationSpace(
        [
          first,
          {
            ...second,
            provenance: {
              ...second.provenance,
              location: { ...second.provenance.location, surfaceAltitudeMeters: 100 },
            },
          },
        ],
        [0.5, 0.5],
        50,
        30,
      ),
    RangeError,
  );
});

test('offline provider obeys explicit coverage policies without an online dependency', async () => {
  const provider = new OfflineAtmosphereProvider([camsText, era5Text, measurementText]);
  const query = {
    validTimeUtc: '2026-10-06T00:00:00Z',
    latitudeDegrees: 50.4,
    longitudeDegrees: 30.5,
  };
  const observations = await provider.load(query);
  assert.equal(observations.length, 4);
  const nearest = selectNearestObservation(observations, query, {
    maxTimeDifferenceSeconds: 0,
    maxDistanceKm: 1,
  });
  assert.equal(nearest.provenance.location.longitudeDegrees, 30.5);
  assert.throws(
    () =>
      selectNearestObservation(
        observations,
        { ...query, validTimeUtc: '2027-01-01T00:00:00Z' },
        { maxTimeDifferenceSeconds: 3600, maxDistanceKm: 10 },
      ),
    RangeError,
  );
});

test('import regression drives transport: higher imported AOD reduces every spectral transmission channel', () => {
  const [before, after] = importAtmosphereFile(camsText);
  const clear = compileOpticalAtmosphere(reconstructOpticalAtmosphere(before!, 0).state);
  const haze = compileOpticalAtmosphere(reconstructOpticalAtmosphere(after!, 0).state);
  const a = spectralTransmittance(clear, PLANET_RADIUS_KM, 0.1),
    b = spectralTransmittance(haze, PLANET_RADIUS_KM, 0.1);
  a.values.forEach((value, i) => assert.ok(b.values[i]! < value));
});
