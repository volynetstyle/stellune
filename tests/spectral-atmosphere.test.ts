import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SPECTRAL_WAVELENGTHS_NM,
  SPECTRAL_WEIGHTS_NM,
  spectralDistribution,
  integrateSpectrum,
} from '../src/engine/observation/spectrum.ts';
import {
  createAtmosphereOpticalState,
  PLANET_RADIUS_KM as R,
  transmittanceStateKey,
} from '../src/engine/observation/atmosphere/state.ts';
import {
  compileOpticalAtmosphere,
  rayleighCrossSectionM2,
  ozoneCrossSectionM2,
  opticalProperties,
} from '../src/engine/observation/atmosphere/optical.ts';
import {
  integrateDensityColumns,
  spectralTransmittance,
  transmittanceCoordinates,
  transmittanceRay,
  extinction550Magnitude,
} from '../src/engine/observation/atmosphere/transmittance.ts';
import { spectralSkySample } from '../src/engine/observation/photometry.ts';
import { solarSpectrum, lunarSpectrum } from '../src/engine/observation/sources.ts';
import {
  mesopicAdaptation,
  pointSourceVisibility,
  visibilityThresholdMagnitude,
  pointThresholdIlluminanceLux,
} from '../src/engine/observation/vision.ts';
import { atmosphereFromMeteorology } from '../src/engine/observation/environment.ts';
import {
  referenceSingleScattering,
  aerosolPhase,
  rayleighPhase,
} from '../src/engine/observation/atmosphere/reference/spectral-rte.ts';
import { apparentAltitudeDegrees } from '../src/engine/observation/geometry/refraction.ts';
import cie from '../src/data/cie-response.json' with { type: 'json' };

test('spectral units and endpoint quadrature cover exactly 400 nm', () => {
  assert.equal(SPECTRAL_WAVELENGTHS_NM.length, 12);
  assert.equal(
    SPECTRAL_WEIGHTS_NM.reduce((a, b) => a + b),
    400,
  );
  assert.equal(
    integrateSpectrum(spectralDistribution('W m^-2 nm^-1', Array<number>(12).fill(2))),
    800,
  );
  assert.throws(() => spectralDistribution('1', [1, 2]), RangeError);
  assert.throws(() => spectralDistribution('1', Array<number>(12).fill(NaN)), RangeError);
});

test('optical state rejects invalid data and owns an immutable spectral snapshot', () => {
  for (const changes of [
    { surfacePressurePa: -1 },
    { surfaceTemperatureK: 0 },
    { aerosolSingleScatteringAlbedo: 1.01 },
    { aerosolAsymmetry: -1 },
    { aerosolScaleHeightKm: 0 },
    { observerAltitudeKm: 101 },
    { ozoneDobsonUnits: NaN },
  ])
    assert.throws(() => createAtmosphereOpticalState(changes), RangeError);
  const samples = Array<number>(12).fill(0.3);
  const state = createAtmosphereOpticalState({ groundAlbedo: { unit: '1', values: samples } });
  samples[0] = 0.9;
  assert.equal(state.groundAlbedo.values[0], 0.3);
  assert.equal(
    transmittanceStateKey(state),
    transmittanceStateKey({
      ...state,
      observerAltitudeKm: 5,
      aerosolAsymmetry: 0.5,
      aerosolSingleScatteringAlbedo: 0.5,
    }),
  );
  assert.notEqual(
    transmittanceStateKey(state),
    transmittanceStateKey({ ...state, ozoneDobsonUnits: 200 }),
  );
});

test('Rayleigh column agrees with independent published wavelength optical-depth approximation', () => {
  const atmosphere = compileOpticalAtmosphere(
    createAtmosphereOpticalState({ aerosolOpticalDepth550: 0, ozoneDobsonUnits: 0 }),
  );
  const [column] = integrateDensityColumns(atmosphere, R, 1, 16384);
  for (const wavelength of [400, 550, 700]) {
    const lambda = wavelength / 1000;
    const reference =
      0.008569 * lambda ** -4 * (1 + 0.0113 * lambda ** -2 + 0.00013 * lambda ** -4);
    const tau = column * atmosphere.coefficients(wavelength).rayleighKmInverse;
    assert.ok(Math.abs(tau / reference - 1) < 0.025, `${wavelength}: ${tau} vs ${reference}`);
  }
  assert.ok(rayleighCrossSectionM2(400) > rayleighCrossSectionM2(700));
});

test('vertical exponential columns, AOD and ozone DU normalization match analytic integrals', () => {
  const atmosphere = compileOpticalAtmosphere(
    createAtmosphereOpticalState({ aerosolScaleHeightKm: 4, aerosolOpticalDepth550: 0.2 }),
  );
  const [rayleigh, aerosol, ozone] = integrateDensityColumns(atmosphere, R, 1, 16384);
  const H = atmosphere.molecularScaleHeightKm;
  assert.ok(Math.abs(rayleigh - H * (1 - Math.exp(-100 / H))) < 1e-6);
  assert.ok(Math.abs(aerosol - 4 * (1 - Math.exp(-25))) < 1e-6);
  assert.ok(Math.abs(ozone - 15) < 1e-6);
  const beta = atmosphere.coefficients(550);
  assert.ok(Math.abs(beta.aerosolKmInverse * aerosol - 0.2) < 1e-7);
  assert.ok(
    Math.abs((beta.ozoneKmInverse * ozone) / (300 * 2.687e20 * ozoneCrossSectionM2(550)) - 1) <
      1e-7,
  );
  for (const height of [0, 12, 25, 85]) {
    const p = opticalProperties(atmosphere, 560, height);
    assert.ok(Math.abs(p.extinction - p.scattering - p.absorption) < 1e-15);
  }
});

test('spherical LUT mapping round-trips horizon, altitude and boundary rays', () => {
  for (const height of [0, 0.1, 3, 50, 100])
    for (const x of [0, 0.01, 0.5, 0.999]) {
      const y = Math.sqrt(((R + height) ** 2 - R ** 2) / ((R + 100) ** 2 - R ** 2));
      const [r, mu] = transmittanceRay(x, y);
      const [xx, yy] = transmittanceCoordinates(r, mu);
      assert.ok(Math.abs(xx - x) < 1e-9);
      assert.ok(Math.abs(yy - y) < 1e-9);
    }
  assert.throws(() => transmittanceCoordinates(R, -0.1), RangeError);
});

test('vacuum transmits unblocked rays; denser air, haze and ozone reduce transmission', () => {
  const base = createAtmosphereOpticalState();
  const vacuum = compileOpticalAtmosphere({
    ...base,
    surfacePressurePa: 0,
    aerosolOpticalDepth550: 0,
    ozoneDobsonUnits: 0,
  });
  assert.ok(spectralTransmittance(vacuum, R, 0).values.every((t) => t === 1));
  assert.ok(spectralTransmittance(vacuum, R, -0.1).values.every((t) => t === 0));
  const clear = compileOpticalAtmosphere(base),
    haze = compileOpticalAtmosphere({ ...base, aerosolOpticalDepth550: 0.3 });
  const clearT = spectralTransmittance(clear, R, 0.05),
    hazeT = spectralTransmittance(haze, R, 0.05);
  clearT.values.forEach((t, i) => assert.ok(hazeT.values[i]! < t));
  assert.ok(extinction550Magnitude(haze) > extinction550Magnitude(clear));
});

test('CIE photopic/scotopic outputs derive from the same nonnegative spectral radiance', () => {
  const sample = spectralSkySample(
    spectralDistribution('W m^-2 sr^-1 nm^-1', Array<number>(12).fill(1)),
  );
  assert.equal(sample.photopicLuminance, 683 * sample.xyz[1]);
  assert.ok(sample.scotopicLuminance > sample.photopicLuminance);
  assert.ok(sample.xyz.every((x) => x > 0));
});

test('solar/lunar source spectra obey distance and phase without sky normalization', () => {
  solarSpectrum(1).values.forEach((value, i) =>
    assert.equal(solarSpectrum(2).values[i], value / 4),
  );
  const full = lunarSpectrum(1, 384400, 0),
    quarter = lunarSpectrum(1, 384400, Math.PI / 2);
  full.values.forEach((value, i) => {
    assert.equal(lunarSpectrum(1, 768800, 0).values[i], value / 4);
    assert.ok(quarter.values[i]! < value);
  });
  assert.ok(lunarSpectrum(1, 384400, Math.PI).values.every((value) => value < 1e-18));
});

test('phase functions integrate to unit solid-angle probability', () => {
  for (const phase of [(c: number) => rayleighPhase(c), (c: number) => aerosolPhase(c, 0.76)]) {
    let integral = 0;
    for (let i = 0; i < 100000; i++)
      integral += (phase(-1 + (2 * (i + 0.5)) / 100000) * 4 * Math.PI) / 100000;
    assert.ok(Math.abs(integral - 1) < 1e-6);
  }
});

test('single-scattering reference obeys linearity and vanishes in vacuum', () => {
  const state = createAtmosphereOpticalState();
  const source = {
    direction: { x: 0, y: 1, z: 0 },
    angularRadius: 0.00465,
    spectralIrradiance: solarSpectrum(1),
    occultation: 1,
  };
  const atmosphere = compileOpticalAtmosphere(state);
  const options = { viewSteps: 64, lightSteps: 256 };
  const single = referenceSingleScattering(atmosphere, [source], { x: 1, y: 0.5, z: 0 }, options);
  const doubled = referenceSingleScattering(
    atmosphere,
    [source, source],
    { x: 1, y: 0.5, z: 0 },
    options,
  );
  single.radiance.forEach((value, i) => {
    assert.ok(value > 0);
    assert.ok(Math.abs(doubled.radiance[i]! / value - 2) < 1e-12);
  });
  const vacuum = compileOpticalAtmosphere({
    ...state,
    surfacePressurePa: 0,
    aerosolOpticalDepth550: 0,
    ozoneDobsonUnits: 0,
  });
  assert.ok(
    referenceSingleScattering(vacuum, [source], { x: 0, y: 1, z: 0 }, options).radiance.every(
      (value) => value === 0,
    ),
  );
});

test('mesopic adaptation and visibility respond to spectrum, background and extinction', () => {
  assert.equal(visibilityThresholdMagnitude(0.0002, 6.5), 6.5);
  assert.ok(pointThresholdIlluminanceLux(1) > pointThresholdIlluminanceLux(0.0002));
  assert.equal(mesopicAdaptation(10, 10), 1);
  assert.equal(mesopicAdaptation(0.0001, 0.0001), 0);
  assert.ok(mesopicAdaptation(0.1, 0.3) > mesopicAdaptation(0.1, 0.1));
  const dark = pointSourceVisibility(3, 1, 0.0002),
    day = pointSourceVisibility(3, 1, 5000);
  assert.ok(dark.visible);
  assert.ok(!day.visible);
  assert.ok(pointSourceVisibility(3, 0.5, 0.0002).thresholdRatio < dark.thresholdRatio);
  assert.equal(pointSourceVisibility(3, 0, 0.0002).visible, false);
});

test('meteorological adapter derives Angstrom and Dobson units; refraction follows pressure', () => {
  const state = atmosphereFromMeteorology({
    surfacePressurePa: 101325,
    surfaceTemperatureK: 288.15,
    aerosolOpticalDepth550: 0.1,
    aerosolOpticalDepth469: 0.1 * (469 / 550) ** -1.3,
    aerosolOpticalDepth670: 0.1 * (670 / 550) ** -1.3,
    totalOzoneKgM2: (300 * 2.687e20 * 0.0479982) / 6.02214076e23,
  });
  assert.ok(Math.abs(state.aerosolAngstromExponent - 1.3) < 1e-12);
  assert.ok(Math.abs(state.ozoneDobsonUnits - 300) < 1e-10);
  assert.ok(apparentAltitudeDegrees(1, state) > 1);
  assert.equal(apparentAltitudeDegrees(1, { ...state, surfacePressurePa: 0 }), 1);
});

test('aerosol scattering albedo and phase can vary spectrally without changing extinction', () => {
  const state = createAtmosphereOpticalState({
    aerosolSingleScatteringAlbedo: spectralDistribution(
      '1',
      [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1],
    ),
    aerosolAsymmetry: spectralDistribution(
      'cosine',
      Array.from({ length: 12 }, (_, i) => -0.2 + i * 0.1),
    ),
  });
  const atmosphere = compileOpticalAtmosphere(state);
  assert.equal(atmosphere.coefficients(380).singleScatteringAlbedo, 0);
  assert.equal(atmosphere.coefficients(780).singleScatteringAlbedo, 1);
  assert.equal(atmosphere.coefficients(380).asymmetry, -0.2);
  const baseline = compileOpticalAtmosphere({
    ...state,
    aerosolSingleScatteringAlbedo: 0.5,
    aerosolAsymmetry: 0,
  });
  const t = spectralTransmittance(atmosphere, R, 1),
    other = spectralTransmittance(baseline, R, 1);
  assert.deepEqual(t.values, other.values);
  assert.ok(
    opticalProperties(atmosphere, 380, 0).scattering <
      opticalProperties(baseline, 380, 0).scattering,
  );
});

test('12-channel quadrature agrees with 401-wavelength CIE integration on a reference day ray', () => {
  const atmosphere = compileOpticalAtmosphere(createAtmosphereOpticalState());
  const source = {
    direction: { x: 0, y: 1, z: 0 },
    angularRadius: 0.00465,
    spectralIrradiance: solarSpectrum(1),
    occultation: 1,
  };
  const view = { x: 1, y: 0.5, z: 0 },
    options = { viewSteps: 64, lightSteps: 256 };
  const sparse = referenceSingleScattering(atmosphere, [source], view, options);
  const dense = referenceSingleScattering(atmosphere, [source], view, {
    ...options,
    wavelengthsNm: Array.from({ length: 401 }, (_, i) => 380 + i),
  });
  const sums = [0, 0, 0, 0];
  dense.radiance.forEach((radiance, i) =>
    cie[i]!.forEach((response, j) => {
      sums[j]! += radiance * response * (i === 0 || i === 400 ? 0.5 : 1);
    }),
  );
  const sample = spectralSkySample(spectralDistribution(sparse.unit, sparse.radiance));
  sample.xyz.forEach((value, i) => assert.ok(Math.abs(value / sums[i]! - 1) < 0.03));
  assert.ok(Math.abs(sample.scotopicLuminance / (1700 * sums[3]!) - 1) < 0.03);
});
