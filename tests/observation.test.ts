import test from 'node:test';
import assert from 'node:assert/strict';
import { Body, GeoVector } from 'astronomy-engine';
import {
  ASTRONOMICAL_UNIT_METERS,
  position,
  convertPositionUnit,
  direction,
  utcInstant,
} from '../src/core/units/index.ts';
import {
  V_BAND_ZERO_MAGNITUDE_IRRADIANCE,
  magnitudeToVBandIrradiance,
  vBandIrradianceToMagnitude,
  planckSpectralRadiance,
  blackbodyLinearRgb,
  bvToTemperature,
} from '../src/science/radiometry/photometric.ts';
import {
  ATMOSPHERE_PROFILES,
  kastenYoungAirmass,
  atmosphericTransmission,
  atmosphericRgbTransmission,
  atmosphereAtElevation,
} from '../src/science/atmosphere/models/empirical.ts';
import {
  OPTICAL_PROFILES,
  collectingArea,
  psfFwhmArcseconds,
  moffatParameters,
  moffatDensity,
  moffatEncircledFlux,
  truncatedMoffatDensity,
  createMoffatKernel,
  createOpticalPsfKernel,
} from '../src/science/optics/psf.ts';
import { psfFwhmPixels } from '../src/rendering/optics/sampling.ts';
import {
  circleOverlapArea,
  discVisibility,
  sphereOcclusion,
} from '../src/science/geometry/occlusion.ts';

function close(actual: number, expected: number, tolerance = 1e-10) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} differs from ${expected} by more than ${tolerance}`,
  );
}

test('CPU units preserve the reference frame and UTC has an explicit Julian epoch', () => {
  const p = position('EQJ', 'AU', { x: 1, y: -2, z: 0.5 });
  const meters = convertPositionUnit(p, 'm');
  assert.equal(meters.frame, 'EQJ');
  assert.equal(meters.unit, 'm');
  assert.equal(meters.x, ASTRONOMICAL_UNIT_METERS);
  close(convertPositionUnit(meters, 'AU').y, -2);
  const unit = direction('ENU', { x: 3, y: 4, z: 0 });
  close(Math.hypot(unit.x, unit.y, unit.z), 1);
  assert.deepEqual(utcInstant(new Date('2000-01-01T12:00:00Z')), {
    julianDay: 2451545,
    scale: 'UTC',
  });
  assert.throws(() => direction('ENU', { x: 0, y: 0, z: 0 }), RangeError);
});

test('five magnitudes correspond to a factor100 in band-integrated flux', () => {
  close(V_BAND_ZERO_MAGNITUDE_IRRADIANCE, 3.168e-9, 1e-20);
  close(magnitudeToVBandIrradiance(0) / magnitudeToVBandIrradiance(5), 100);
  close(
    magnitudeToVBandIrradiance(-1.46) / magnitudeToVBandIrradiance(0),
    3.837072454922786,
    1e-10,
  );
  for (const magnitude of [-26.74, -12.5, -1.46, 0, 6, 22]) {
    close(vBandIrradianceToMagnitude(magnitudeToVBandIrradiance(magnitude)), magnitude);
  }
});

test('Planck colors move from warm to blue while preserving luminance', () => {
  const warm = blackbodyLinearRgb(3000);
  const cool = blackbodyLinearRgb(12000);
  assert.ok(warm[0] > warm[2]);
  assert.ok(cool[2] > cool[0]);
  for (const temperature of [1000, 3000, 5778, 12000, 50000]) {
    const color = blackbodyLinearRgb(temperature);
    close(color[0] * 0.2126 + color[1] * 0.7152 + color[2] * 0.0722, 1);
    assert.ok(color.every((channel) => Number.isFinite(channel) && channel >= 0));
  }
  // Wien's displacement law predicts a peak near500nm for a5800K blackbody.
  assert.ok(planckSpectralRadiance(500, 5800) > planckSpectralRadiance(400, 5800));
  assert.ok(planckSpectralRadiance(500, 5800) > planckSpectralRadiance(600, 5800));
  close(bvToTemperature(0.65), 5778.423731066208, 1e-8);
});

test('Kasten–Young airmass remains finite at the apparent horizon', () => {
  close(kastenYoungAirmass(0), 37.91960837783621, 1e-10);
  close(kastenYoungAirmass(30), 1.9942928525292494, 1e-10);
  close(kastenYoungAirmass(90), 0.9997119918558381, 1e-10);
  assert.equal(kastenYoungAirmass(-1), Infinity);
});

test('atmospheric extinction reddens low sources and decreases with molecular pressure', () => {
  const zenith = atmosphericRgbTransmission(90);
  const low = atmosphericRgbTransmission(5);
  assert.ok(low[0] > low[1] && low[1] > low[2]);
  assert.ok(low.every((channel, index) => channel < zenith[index]!));
  assert.ok(
    atmosphericTransmission(30, 550, ATMOSPHERE_PROFILES.urban) <
      atmosphericTransmission(30, 550, ATMOSPHERE_PROFILES.clear),
  );
  const mountain = atmosphereAtElevation(ATMOSPHERE_PROFILES.clear, 3000);
  assert.ok(atmosphericTransmission(30, 550, mountain) > atmosphericTransmission(30, 550));
  assert.deepEqual(atmosphericRgbTransmission(45, ATMOSPHERE_PROFILES.space), [1, 1, 1]);
  assert.deepEqual(atmosphericRgbTransmission(-1), [0, 0, 0]);
});

test('continuous Moffat has finite unit flux and the declared half-maximum width', () => {
  const psf = moffatParameters(2, 2.5);
  close(moffatDensity(1, psf) / moffatDensity(0, psf), 0.5);
  close(moffatEncircledFlux(0, psf), 0);
  close(moffatEncircledFlux(Infinity, psf), 1);
  const radius = 100 * psf.alpha;
  const count = 40000;
  const step = radius / count;
  let integral = 0;
  for (let i = 0; i < count; i++) {
    const r = (i + 0.5) * step;
    integral += 2 * Math.PI * r * moffatDensity(r, psf) * step;
  }
  close(integral, 1, 2e-6);
  assert.throws(() => moffatParameters(1, 1), RangeError);
});

test('truncated optical PSF preserves flux under FWHM, instrument and footprint changes', () => {
  for (const size of [15, 32, 65]) {
    for (const fwhm of [0.85, 2, 5]) {
      const kernel = createMoffatKernel(size, fwhm);
      close(
        kernel.reduce((sum, value) => sum + value, 0),
        1,
        1e-12,
      );
      assert.ok(kernel.every((value) => Number.isFinite(value) && value >= 0));
      for (const mode of ['eye', 'camera', 'telescope'] as const) {
        const optical = createOpticalPsfKernel(size, fwhm, OPTICAL_PROFILES[mode].moffatBeta, mode);
        close(
          optical.reduce((sum, value) => sum + value, 0),
          1,
          1e-12,
        );
      }
    }
  }
  const psf = moffatParameters(2);
  assert.equal(truncatedMoffatDensity(11, 10, psf), 0);
  close(truncatedMoffatDensity(0, 10, psf) * moffatEncircledFlux(10, psf), moffatDensity(0, psf));
});

test('optical width follows aperture while collecting area follows diameter squared', () => {
  assert.ok(
    psfFwhmArcseconds(OPTICAL_PROFILES.telescope) < psfFwhmArcseconds(OPTICAL_PROFILES.eye),
  );
  close(
    collectingArea({ ...OPTICAL_PROFILES.camera, apertureMeters: 0.08 }) /
      collectingArea(OPTICAL_PROFILES.camera),
    4,
  );
  const noFloor = psfFwhmPixels(OPTICAL_PROFILES.eye, 5, 1080, 0);
  close(psfFwhmPixels(OPTICAL_PROFILES.eye, 5, 2160, 0), 2 * noFloor);
});

test('uniform solar-disc visibility covers disjoint, partial, annular and total eclipses', () => {
  assert.equal(circleOverlapArea(1, 1, 2), 0);
  close(circleOverlapArea(1, 1, 1), (2 * Math.PI) / 3 - Math.sqrt(3) / 2);
  assert.equal(discVisibility(1, 1, 2), 1);
  assert.equal(discVisibility(1, 2, 0), 0);
  close(discVisibility(2, 1, 0), 0.75);
  const partial = discVisibility(1, 1, 1);
  assert.ok(partial > 0 && partial < 1);
  close(circleOverlapArea(2, 1, 1.5), circleOverlapArea(1, 2, 1.5));
});

test('sphere eclipse geometry ignores background blockers and supports shared-unit scaling', () => {
  const observer = { x: 0, y: 0, z: 0 };
  const sun = { center: { x: 1000, y: 0, z: 0 }, radius: 10 };
  const front = { center: { x: 10, y: 0, z: 0 }, radius: 0.2 };
  assert.equal(sphereOcclusion(observer, sun, front).sunlightVisibleFraction, 0);
  assert.equal(
    sphereOcclusion(observer, sun, {
      ...front,
      center: { x: 2000, y: 0, z: 0 },
    }).sunlightVisibleFraction,
    1,
  );
  const partial = { center: { x: 10, y: 0.1, z: 0 }, radius: 0.1 };
  const result = sphereOcclusion(observer, sun, partial);
  assert.ok(result.sunlightVisibleFraction > 0 && result.sunlightVisibleFraction < 1);
  close(
    sphereOcclusion(
      observer,
      { center: { x: 1e6, y: 0, z: 0 }, radius: 1e4 },
      { center: { x: 1e4, y: 100, z: 0 }, radius: 100 },
    ).sunlightVisibleFraction,
    result.sunlightVisibleFraction,
    1e-9,
  );
});

test('ephemeris geometry blocks direct sunlight at the2025 total lunar eclipse', () => {
  // NASA GSFC maximum is approximately06:58:42UT on14March2025:
  // https://eclipse.gsfc.nasa.gov/LEplot/LEplot2001/LE2025Mar14T.pdf
  const eclipse = new Date('2025-03-14T06:59:00Z');
  const auKm = ASTRONOMICAL_UNIT_METERS / 1000;
  const sunlightAtMoon = (date: Date) =>
    sphereOcclusion(
      GeoVector(Body.Moon, date, false),
      { center: GeoVector(Body.Sun, date, false), radius: 695700 / auKm },
      { center: { x: 0, y: 0, z: 0 }, radius: 6371 / auKm },
    ).sunlightVisibleFraction;
  assert.equal(sunlightAtMoon(eclipse), 0);
  assert.equal(sunlightAtMoon(new Date('2025-03-14T02:00:00Z')), 1);
});
