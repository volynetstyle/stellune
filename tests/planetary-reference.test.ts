import test from 'node:test';
import assert from 'node:assert/strict';
import {
  spectralDistribution,
  SPECTRAL_WAVELENGTHS_NM,
} from '../src/engine/observation/spectrum.ts';
import { createShape, ellipsoidInterval } from '../src/engine/planetary/geometry.ts';
import { sampleField, cloudOpticalDepth } from '../src/engine/planetary/fields.ts';
import {
  createMedium,
  layerDensity,
  phaseFunction,
  ringOpticalDepth,
  solveMultipleScattering,
} from '../src/engine/planetary/media.ts';
import { compilePlanet, surfaceRadiance } from '../src/engine/planetary/transport.ts';
import { createSolarIllumination } from '../src/engine/planetary/illumination.ts';
import {
  resizeRaster,
  validateCloudState,
  decodeNumericRaster,
  decodeTiff,
  decodeFits,
} from '../src/engine/planetary/data.ts';
import { validatePlanet } from '../src/engine/planetary/validation.ts';
import { sensorSignal } from '../src/engine/planetary/observations.ts';
import type {
  RasterField,
  PlanetSurface,
  AtmosphericLayer,
} from '../src/engine/planetary/types.ts';

const close = (a: number, b: number, tolerance = 1e-10) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
const epoch = { scale: 'TDB' as const, julianDay: 2451545 };
const fraction = (value: number) => spectralDistribution('1', Array<number>(12).fill(value));
const field = (values: number[], width = 2, height = 2): RasterField => ({
  semantic: 'height',
  unit: 'm',
  channels: 1,
  width,
  height,
  values,
  datum: { name: 'radial sphere', radiusMeters: 10 },
  mapping: {
    projection: 'equirectangular',
    latitudeType: 'planetocentric',
    longitudeDirection: 'east',
    centralLongitudeDegrees: 0,
    northFirst: true,
  },
  provenance: {
    source: 'Analytic fixture',
    url: 'https://example.org/fixture',
    license: 'CC0',
    attribution: 'Tests',
    quality: 'approximation',
    assumptions: [],
  },
});
const asset: PlanetSurface = {
  id: 'Reference',
  kind: 'surface',
  shape: { referenceEllipsoid: { radiiMeters: [10, 10, 8] } },
  reflectance: { bands: fraction(0.3), model: { kind: 'lambert' } },
  provenance: [],
};

test('distant misses do not become tangent hits through discriminant cancellation', () => {
  const sphere = { radiiMeters: [1, 1, 1] as const };
  const ray = { origin: { x: 1e9, y: 1.5, z: 0 }, direction: { x: -1, y: 0, z: 0 } };
  assert.equal(ellipsoidInterval(sphere, ray), null);
  assert.equal(createShape(sphere).intersect(ray), null);
  const tangent = createShape(sphere).intersect({ ...ray, origin: { ...ray.origin, y: 1 } });
  close(tangent!.distance, 1e9);
});

test('constant radial DEM matches analytic sphere roots, including tangents and clipped inside rays', () => {
  const geometry = createShape(asset.shape.referenceEllipsoid, field([2, 2, 2, 2]));
  for (const y of [0, 3, 9, 12]) {
    const ray = { origin: { x: 20, y, z: 0 }, direction: { x: -1, y: 0, z: 0 } };
    const hit = geometry.intersect(ray)!;
    close(hit.distance, 20 - Math.sqrt(144 - y * y), 1e-7);
    close(Math.hypot(hit.point.x, hit.point.y, hit.point.z), 12);
    close(hit.normal.x, hit.point.x / 12);
  }
  assert.equal(
    geometry.intersect({
      origin: { x: 0, y: 0, z: 0 },
      direction: { x: 1, y: 0, z: 0 },
      maximum: 11,
    }),
    null,
  );
  assert.throws(
    () => createShape(asset.shape.referenceEllipsoid, field([-10, 0, 0, 0])),
    /positive/,
  );
  const planet = compilePlanet({
    ...asset,
    shape: { ...asset.shape, height: field([2, 2, 2, 2]) },
  });
  close(planet.extentMeters, 12);
});

test('CPU bilinear sampler matches direct weights, seam periodicity and map conventions', () => {
  const raster = field([0, 2, 4, 6, 8, 10], 3, 2);
  const coordinates = { longitude: -Math.PI / 2, latitude: 0 };
  close(sampleField(raster, coordinates), 3.5);
  close(
    sampleField(raster, { ...coordinates, longitude: coordinates.longitude + 6 * Math.PI }),
    3.5,
  );
  close(
    sampleField(
      { ...raster, mapping: { ...raster.mapping, longitudeDirection: 'west' } },
      { ...coordinates, longitude: Math.PI / 2 },
    ),
    3.5,
  );
  assert.throws(() => sampleField(raster, coordinates, 0, 0), RangeError);
});

test('cloud epoch interpolation handles both boundaries, nearest, singleton and advected periodic maps', () => {
  const cloud = (value: number) => ({
    ...field([value, value, value, value]),
    semantic: 'optical-depth' as const,
    unit: '1' as const,
  });
  const state = validateCloudState({
    epochs: [
      { epoch, opticalDepth: cloud(2) },
      { epoch: { ...epoch, julianDay: epoch.julianDay + 2 }, opticalDepth: cloud(6) },
    ],
    interpolation: 'linear',
    angularVelocityRadiansPerSecond: 0,
    provenance: field([0, 0, 0, 0]).provenance,
  });
  const coordinates = { longitude: 0, latitude: 0 };
  for (const [delta, expected] of [
    [-1, 2],
    [0, 2],
    [1, 4],
    [2, 6],
    [3, 6],
  ])
    close(cloudOpticalDepth(state, epoch.julianDay + delta!, coordinates), expected!);
  close(
    cloudOpticalDepth({ ...state, interpolation: 'nearest' }, epoch.julianDay + 1.1, coordinates),
    6,
  );
  close(
    cloudOpticalDepth(
      { ...state, epochs: state.epochs.slice(0, 1) },
      epoch.julianDay + 100,
      coordinates,
    ),
    2,
  );
  const advected = {
    ...state,
    epochs: [{ epoch, opticalDepth: { ...cloud(0), values: [0, 2, 0, 2] } }],
    angularVelocityRadiansPerSecond: (2 * Math.PI) / 86400,
  };
  close(
    cloudOpticalDepth(advected, epoch.julianDay + 1, coordinates),
    cloudOpticalDepth(advected, epoch.julianDay, coordinates),
  );
});

test('radial exponential atmospheric column agrees with its analytic Beer-Lambert integral', () => {
  const layer: AtmosphericLayer = {
    baseAltitudeMeters: 0,
    topAltitudeMeters: 5,
    scaleHeightMeters: 2,
    opticalDepth: fraction(0.7),
    singleScatteringAlbedo: fraction(0),
    asymmetry: 0,
    phase: 'rayleigh',
  };
  const medium = createMedium(
    { radiiMeters: [10, 10, 10] },
    { layers: [layer], scatteringOrders: 0 },
    1024,
  );
  const actual = medium.transmittance(
    { origin: { x: 10, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } },
    epoch,
  );
  close(actual.values[0]!, Math.exp(-0.7), 1e-7);
  const center = medium.coefficients({ x: 0, y: 0, z: 0 }, epoch.julianDay);
  assert.ok(center.extinction.every((v) => v === 0));
  close(layerDensity({ ...layer, scaleHeightMeters: 1e15 }, 2.5), 1 / 5, 1e-12);
  assert.throws(
    () =>
      createMedium(
        { radiiMeters: [10, 10, 10] },
        { layers: [{ ...layer, scaleHeightMeters: Infinity }], scatteringOrders: 0 },
      ),
    RangeError,
  );
});

test('planetary Rayleigh and HG probabilities normalize independently over solid angle', () => {
  const n = 20000;
  for (const kind of ['rayleigh', 'henyey-greenstein'] as const)
    for (const g of [-0.7, 0, 0.7]) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += phaseFunction(kind, -1 + (2 * (i + 0.5)) / n, g);
      close((sum * 4 * Math.PI) / n, 1, 5e-7);
    }
  const a = solveMultipleScattering(0.5, 0.8, 0, 0.7, 1);
  const b = solveMultipleScattering(0.5, 0.8, 0, 0.7, 3);
  assert.ok(a.every((v, i) => Number.isFinite(v) && v >= 0 && b[i]! >= v));
});

test('area resampling conserves means for fractional downsampling and upsampling', () => {
  const raster = { width: 3, height: 2, channels: 1, values: [0, 3, 6, 9, 12, 15] };
  assert.deepEqual(resizeRaster(raster, 2, 1).values, [5.5, 9.5]);
  for (const [width, height] of [
    [2, 1],
    [5, 7],
    [1, 1],
  ]) {
    const resized = resizeRaster(raster, width!, height!);
    close(resized.values.reduce((a, b) => a + b, 0) / resized.values.length, 7.5);
  }
});

test('narrow sensor filters integrate piecewise-linear spectra without dropping sub-band energy', () => {
  const radiance = spectralDistribution('W m^-2 sr^-1 nm^-1', Array<number>(12).fill(2));
  close(
    sensorSignal(radiance, {
      name: 'triangle',
      wavelengthsNm: [501, 505, 509],
      sensitivity: [0, 1, 0],
    }),
    8,
  );
  const ramp = spectralDistribution(
    'W m^-2 sr^-1 nm^-1',
    SPECTRAL_WAVELENGTHS_NM.map((w) => w - 380),
  );
  close(
    sensorSignal(ramp, { name: 'ramp', wavelengthsNm: [400, 410], sensitivity: [0, 1] }),
    400 / 3,
  );
});

test('planet boundary rejects invalid material, phase, cloud and ring metadata', () => {
  assert.throws(
    () =>
      validatePlanet({
        ...asset,
        reflectance: {
          ...asset.reflectance,
          model: {
            kind: 'hapke',
            singleScatteringAlbedo: 0.5,
            asymmetry: 0,
            oppositionAmplitude: 0,
            oppositionWidth: 1,
            roughnessRadians: 0,
            referenceReflectance: 0,
          },
        },
      }),
    RangeError,
  );
  assert.throws(
    () =>
      validatePlanet({
        ...asset,
        reflectance: {
          ...asset.reflectance,
          model: {
            kind: 'ocean',
            refractiveIndex: Infinity,
            windSpeedMetersPerSecond: 0,
            diffuse: fraction(0),
          },
        },
      }),
    RangeError,
  );
  const ring = {
    innerRadiusMeters: 12,
    outerRadiusMeters: Infinity,
    halfThicknessMeters: 0.1,
    profile: [
      { radiusMeters: 12, normalOpticalDepth: 0.5 },
      { radiusMeters: 20, normalOpticalDepth: 0.5 },
    ],
    singleScatteringAlbedo: fraction(0.5),
    asymmetry: 0,
    provenance: field([0, 0, 0, 0]).provenance,
  };
  assert.throws(() => validatePlanet({ ...asset, rings: ring }), RangeError);
  close(ringOpticalDepth(ring.profile, 16), 0.5);
});

test('surface integrator includes a hit exactly at the maximum ray distance', () => {
  const shape = createShape({ radiiMeters: [10, 10, 8] });
  const result = surfaceRadiance(
    {
      objects: [
        {
          geometry: shape,
          material: {
            evaluate: () => spectralDistribution('W m^-2 sr^-1 nm^-1', Array<number>(12).fill(1)),
          },
        },
      ],
      opaque: [],
    },
    { origin: { x: 0, y: 0, z: 16 }, direction: { x: 0, y: 0, z: -1 }, maximum: 8 },
    createSolarIllumination({ x: 0, y: 0, z: 149597870700 }, 1),
    epoch,
  );
  assert.ok(result.radiance.values[0]! > 0);
});

test('numeric decoders preserve signed samples in both byte orders and reject lossy or malformed layouts', () => {
  for (const little of [true, false]) {
    const buffer = new ArrayBuffer(272),
      view = new DataView(buffer);
    view.setUint16(0, little ? 0x4949 : 0x4d4d);
    view.setUint16(2, 42, little);
    view.setUint32(4, 8, little);
    view.setUint16(8, 9, little);
    const tags = [
      [256, 4],
      [257, 2],
      [258, 16],
      [259, 1],
      [273, 256],
      [277, 1],
      [279, 16],
      [284, 1],
      [339, 2],
    ];
    tags.forEach(([tag, value], i) => {
      const offset = 10 + i * 12;
      view.setUint16(offset, tag!, little);
      view.setUint16(offset + 2, 4, little);
      view.setUint32(offset + 4, 1, little);
      view.setUint32(offset + 8, value!, little);
    });
    const expected = [-32768, -7, 0, 1, 2, 3, 9, 32767];
    expected.forEach((value, i) => view.setInt16(256 + i * 2, value, little));
    assert.deepEqual(decodeTiff(buffer).values, expected);
    assert.deepEqual(
      decodeNumericRaster(buffer, 'raw', {
        width: 4,
        height: 2,
        channels: 1,
        bits: 16,
        floatingPoint: false,
        signed: true,
        littleEndian: little,
        offsetBytes: 256,
      }).values,
      expected,
    );
    assert.throws(() => decodeTiff(buffer.slice(0, 260)), RangeError);
  }
  const huge = new ArrayBuffer(8);
  new DataView(huge).setBigInt64(0, 9007199254740993n, true);
  assert.throws(
    () =>
      decodeNumericRaster(huge, 'raw', {
        width: 1,
        height: 1,
        channels: 1,
        bits: 64,
        floatingPoint: false,
        signed: true,
        littleEndian: true,
        offsetBytes: 0,
      }),
    /exact integer/,
  );
  assert.throws(
    () =>
      decodeNumericRaster(huge, 'raw', {
        width: -1,
        height: 1,
        channels: 1,
        bits: 16,
        floatingPoint: false,
        signed: true,
        littleEndian: true,
        offsetBytes: 0,
      }),
    RangeError,
  );
});

test('FITS image extensions are decoded after an empty primary HDU', () => {
  const buffer = new ArrayBuffer(8640);
  const writeHeader = (offset: number, cards: string[]) =>
    new Uint8Array(buffer, offset, 2880).set(
      new TextEncoder().encode(
        cards
          .map((card) => card.padEnd(80))
          .join('')
          .padEnd(2880),
      ),
    );
  writeHeader(0, [
    'SIMPLE  =                    T',
    'BITPIX  =                    8',
    'NAXIS   =                    0',
    'END',
  ]);
  writeHeader(2880, [
    "XTENSION= 'IMAGE'",
    'BITPIX  =                  -32',
    'NAXIS   =                    2',
    'NAXIS1  =                    2',
    'NAXIS2  =                    2',
    'BSCALE  =                  0.5',
    'BZERO   =                    3',
    'END',
  ]);
  const view = new DataView(buffer);
  [0, 2, 4, 6].forEach((value, i) => view.setFloat32(5760 + i * 4, value));
  assert.deepEqual(decodeFits(buffer, 1).values, [3, 4, 5, 6]);
  assert.throws(() => decodeFits(buffer, -1), RangeError);
  new Uint8Array(buffer, 2880, 80).set(new TextEncoder().encode("XTENSION= 'BINTABLE'".padEnd(80)));
  assert.throws(() => decodeFits(buffer, 1), /IMAGE HDUs/);
});

test('ring and atmospheric transport preserve foreground light and ignore blockers behind the aperture', () => {
  const layer: AtmosphericLayer = {
    baseAltitudeMeters: 0,
    topAltitudeMeters: 20,
    scaleHeightMeters: 1e12,
    opticalDepth: fraction(0.2),
    singleScatteringAlbedo: fraction(1),
    asymmetry: 0,
    phase: 'henyey-greenstein',
  };
  const ring = {
    innerRadiusMeters: 12,
    outerRadiusMeters: 20,
    halfThicknessMeters: 0.1,
    profile: [
      { radiusMeters: 12, normalOpticalDepth: 0.7 },
      { radiusMeters: 20, normalOpticalDepth: 0.7 },
    ],
    singleScatteringAlbedo: fraction(0),
    asymmetry: 0,
    provenance: field([0, 0, 0, 0]).provenance,
  };
  const planet = compilePlanet(
    {
      ...asset,
      shape: { referenceEllipsoid: { radiiMeters: [10, 10, 10] } },
      atmosphere: { layers: [layer], scatteringOrders: 0 },
      rings: ring,
    },
    { mediumSteps: 128 },
  );
  const light = { ...createSolarIllumination({ x: 0, y: 0, z: 149597870700 }, 1), radiusMeters: 0 };
  const ray = { origin: { x: 15, y: 0, z: 40 }, direction: { x: 0, y: 0, z: -1 } };
  const depth = 2 * Math.sqrt(30 ** 2 - 15 ** 2) * 0.01;
  const near = (1 - Math.exp(-depth)) / (8 * Math.PI);
  const far = (Math.exp(-depth) - Math.exp(-2 * depth)) / (8 * Math.PI);
  const expected = near + Math.exp(-2 * 0.7) * far;
  const actual = planet.trace(ray, light, epoch);
  close(actual.radiance.values[0]! / light.spectralIrradiance.values[0]!, expected, 2e-5);
  const behind = {
    intersect: () => ({
      distance: 1000,
      point: { x: 15, y: 0, z: -960 },
      normal: { x: 0, y: 0, z: 1 },
      coordinates: { longitude: 0, latitude: 0 },
    }),
  };
  // This blocker answers only view rays; a distant object behind the planet is
  // neither a foreground mask nor a solar shadow caster in this configuration.
  const blocker = {
    intersect: (query: typeof ray) => (query.direction.z < 0 ? behind.intersect() : null),
  };
  close(planet.trace(ray, light, epoch, [blocker]).radiance.values[0]!, actual.radiance.values[0]!);
  const expectedOpacity = 1 - Math.exp(-depth - 0.7);
  close(actual.opacity, expectedOpacity, 1e-8);
});
