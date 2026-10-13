import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GeoVector, AstroTime, Body } from 'astronomy-engine';
import { fraction, PLANET_ASSETS } from '../src/engine/planetary/catalog.ts';
import { createShape } from '../src/engine/planetary/geometry.ts';
import {
  validateField,
  sampleField,
  cloudOpticalDepth,
  normalizeChroma,
} from '../src/engine/planetary/fields.ts';
import { rossLiKernels, brdfValue, fresnelDielectric } from '../src/engine/planetary/brdf.ts';
import {
  solarIrradiance,
  createSolarIllumination,
  solarDiscDirections,
} from '../src/engine/planetary/illumination.ts';
import {
  ringTransmission,
  ringOpticalDepth,
  createMedium,
  solveMultipleScattering,
  phaseFunction,
} from '../src/engine/planetary/media.ts';
import { createRingMedium } from '../src/engine/planetary/rings.ts';
import { compilePlanet, renderPlanet } from '../src/engine/planetary/transport.ts';
import { SpkKernel, SpiceEphemeris, parsePck, LeapSeconds } from '../src/engine/planetary/spice.ts';
import { transpose, transform, length, sub, dot } from '../src/shared/vector.ts';
import { sensorSignal, compareObservation } from '../src/engine/planetary/observations.ts';
import { decodeFits, decodeNumericRaster, attachField } from '../src/engine/planetary/data.ts';
import type { DataProvenance, PlanetSurface, RasterField } from '../src/engine/planetary/types.ts';

const provenance: DataProvenance = {
  source: 'Synthetic unit fixture',
  url: 'https://example.org/fixture',
  license: 'CC0',
  attribution: 'Stellune tests',
  quality: 'approximation',
  assumptions: ['Synthetic, not a calibrated planetary observation.'],
};
const epoch = { scale: 'TDB' as const, julianDay: 2451545 };
const raster = (semantic: RasterField['semantic'], values = [0, 1, 2, 3]): RasterField => ({
  width: 2,
  height: 2,
  channels: 1,
  semantic,
  unit: semantic === 'height' ? 'm' : '1',
  values,
  mapping: {
    projection: 'equirectangular',
    latitudeType: 'planetocentric',
    longitudeDirection: 'east',
    centralLongitudeDegrees: 0,
    northFirst: true,
  },
  ...(semantic === 'height' ? { datum: { name: 'test sphere', radiusMeters: 10 } } : {}),
  provenance,
});
const close = (a: number, b: number, error = 1e-10) =>
  assert.ok(Math.abs(a - b) <= error, `${a} != ${b}`);
const sphere: PlanetSurface = {
  id: 'Fixture',
  kind: 'surface',
  shape: { referenceEllipsoid: { radiiMeters: [10, 10, 10] } },
  reflectance: { bands: fraction(0.3), model: { kind: 'lambert' } },
  provenance: [provenance],
};

test('physical field invariant rejects missing datum, false units and radiance as material', () => {
  assert.throws(() =>
    validateField({ ...raster('height'), datum: undefined } as unknown as RasterField),
  );
  assert.throws(() => validateField({ ...raster('height'), unit: '1' }));
  assert.throws(() =>
    attachField(PLANET_ASSETS['Jupiter']!, raster('reflectance', [0.1, 0.1, 0.1, 0.1])),
  );
  assert.throws(() =>
    attachField(sphere, { ...raster('radiance', [1, 1, 1, 1]), unit: 'W m^-2 sr^-1 nm^-1' }),
  );
});
test('periodic longitude, pole clamping and east/west conventions agree', () => {
  const field = raster('height');
  close(
    sampleField(field, { longitude: -Math.PI, latitude: Math.PI / 2 }),
    sampleField(field, { longitude: Math.PI, latitude: Math.PI / 2 }),
  );
  close(sampleField(field, { longitude: -Math.PI / 2, latitude: Math.PI / 2 }), 0);
  close(
    sampleField(
      { ...field, mapping: { ...field.mapping, longitudeDirection: 'west' } },
      { longitude: Math.PI / 2, latitude: Math.PI / 2 },
    ),
    0,
  );
});
test('ellipsoid shape, inside rays, grazing rays and declared DEM datum alter actual intersections', () => {
  const shape = createShape({ radiiMeters: [10, 10, 8] });
  close(
    shape.intersect({ origin: { x: 0, y: 0, z: 20 }, direction: { x: 0, y: 0, z: -1 } })!.distance,
    12,
  );
  close(
    shape.intersect({ origin: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } })!.distance,
    10,
  );
  assert.equal(
    shape.intersect({ origin: { x: 11, y: 0, z: 20 }, direction: { x: 0, y: 0, z: -1 } }),
    null,
  );
  const dem = createShape(sphere.shape.referenceEllipsoid, raster('height', [1, 1, 1, 1]));
  close(
    dem.intersect({ origin: { x: 0, y: 0, z: 20 }, direction: { x: 0, y: 0, z: -1 } })!.distance,
    9,
    1e-6,
  );
});
test('ellipsoid intersections select surface roots within the ray limits', () => {
  const shape = createShape({ radiiMeters: [8, 10, 8] });
  const ray = { origin: { x: 20, y: 0, z: 0 }, direction: { x: -1, y: 0, z: 0 } };
  close(shape.intersect({ ...ray, minimum: 15 })!.distance, 28);
  assert.equal(shape.intersect({ ...ray, minimum: 15, maximum: 25 }), null);
  assert.equal(
    shape.intersect({ origin: { x: 0, y: 0, z: 0 }, direction: ray.direction, maximum: 5 }),
    null,
  );
  close(shape.intersect({ ...ray, minimum: 12, maximum: 12 })!.distance, 12);
  close(
    shape.intersect({ origin: { x: 8, y: -20, z: 0 }, direction: { x: 0, y: 1, z: 0 } })!.distance,
    20,
  );
});

test('solar irradiance and finite disc shrink with distance without a body-specific constant', () => {
  close(solarIrradiance(149597870700), 1361);
  close(solarIrradiance(2 * 149597870700), 1361 / 4);
  for (const au of [0.3871, 1, 30.042]) {
    const light = createSolarIllumination({ x: 0, y: 0, z: au * 149597870700 }, 16),
      directions = solarDiscDirections(light, { x: 0, y: 0, z: 0 });
    assert.equal(directions.length, 16);
    assert.ok(directions.some((v) => v.x !== 0));
    for (const v of directions) close(length(v), 1);
  }
});
test('Ross/Li nadir kernels vanish and Fresnel/ocean glint respond to geometry', () => {
  const [ross, li] = rossLiKernels(1, 1, 1);
  close(ross, 0);
  close(li, 0);
  close(fresnelDielectric(1, 1.333), ((1.333 - 1) / (1.333 + 1)) ** 2);
  assert.ok(fresnelDielectric(0.1, 1.333) > fresnelDielectric(1, 1.333));
  const intersection = {
    distance: 1,
    point: { x: 0, y: 0, z: 10 },
    normal: { x: 0, y: 0, z: 1 },
    coordinates: { longitude: 0, latitude: Math.PI / 2 },
  };
  const ctx = {
      intersection,
      incoming: { x: 0, y: 0, z: 1 },
      outgoing: { x: 0, y: 0, z: 1 },
      epoch,
    },
    model = {
      kind: 'ocean' as const,
      refractiveIndex: 1.333,
      windSpeedMetersPerSecond: 2,
      diffuse: fraction(0.004),
    };
  const glint = brdfValue(model, fraction(1), ctx)[6]!;
  assert.ok(
    glint > brdfValue(model, fraction(1), { ...ctx, outgoing: { x: 0.6, y: 0, z: 0.8 } })[6]!,
  );
});
test('TES normalization preserves weighted energy and temporal cloud fields bracket/advection states', () => {
  const c = normalizeChroma(
    0.2,
    Array.from({ length: 12 }, (_, i) => 0.5 + i / 12),
    Array<number>(12).fill(1),
  );
  close(c.values.reduce((a, b) => a + b) / 12, 0.2);
  const state = {
    epochs: [
      { epoch, opticalDepth: raster('optical-depth', [1, 1, 1, 1]) },
      {
        epoch: { ...epoch, julianDay: 2451547 },
        opticalDepth: raster('optical-depth', [3, 3, 3, 3]),
      },
    ],
    interpolation: 'linear' as const,
    angularVelocityRadiansPerSecond: 0,
    provenance,
  };
  close(cloudOpticalDepth(state, 2451546, { longitude: 0, latitude: 0 }), 2);
  close(cloudOpticalDepth(state, 2451550, { longitude: 0, latitude: 0 }), 3);
});
test('normal/slant ring depth obeys Beer-Lambert and transparent gaps remain transparent', () => {
  close(ringTransmission(0.3, 1), Math.exp(-0.3));
  close(ringTransmission(0.3, 0.5), Math.exp(-0.6));
  assert.equal(ringTransmission(0, 0), 1);
  assert.equal(ringTransmission(1, 0), 0);
  close(
    ringOpticalDepth(
      [
        { radiusMeters: 1, normalOpticalDepth: 0.1 },
        { radiusMeters: 2, normalOpticalDepth: 0.3 },
      ],
      1.5,
    ),
    0.2,
  );
});

test('ring scattering at opposition uses the backscattering angle between photon directions', () => {
  const ring = createRingMedium({
    innerRadiusMeters: 12,
    outerRadiusMeters: 20,
    halfThicknessMeters: 0.01,
    profile: [
      { radiusMeters: 12, normalOpticalDepth: 0.2 },
      { radiusMeters: 20, normalOpticalDepth: 0.2 },
    ],
    singleScatteringAlbedo: fraction(0.8),
    asymmetry: 0.5,
    provenance,
  });
  const ray = { origin: { x: 15, y: 0, z: 20 }, direction: { x: 0, y: 0, z: -1 } },
    point = { x: 15, y: 0, z: 0 },
    illumination = createSolarIllumination({ x: 0, y: 0, z: 149597870700 }, 1),
    incoming = solarDiscDirections(illumination, point)[0]!,
    mu0 = Math.abs(incoming.z),
    integral = (1 - Math.exp(-0.2 * (1 + 1 / mu0))) / (1 + 1 / mu0),
    expected =
      illumination.spectralIrradiance.values[6]! *
      0.8 *
      phaseFunction('henyey-greenstein', dot(incoming, ray.direction), 0.5) *
      integral;
  close(ring.scattering({ ray, epoch, illumination }).values[6]!, expected);
});
test('volume transfer vanishes in vacuum and multiple orders add diffuse light rather than changing transmission', () => {
  const atmosphere = {
    layers: [
      {
        baseAltitudeMeters: 0,
        topAltitudeMeters: 10,
        scaleHeightMeters: 3,
        opticalDepth: fraction(0),
        singleScatteringAlbedo: fraction(1),
        asymmetry: 0,
        phase: 'rayleigh' as const,
      },
    ],
    scatteringOrders: 0,
  };
  const medium = createMedium(sphere.shape.referenceEllipsoid, atmosphere, 128),
    ray = { origin: { x: 0, y: 0, z: 20 }, direction: { x: 0, y: 0, z: -1 }, maximum: 10 },
    light = createSolarIllumination({ x: 0, y: 0, z: 149597870700 }, 1);
  assert.deepEqual(medium.transmittance(ray, epoch).values, Array<number>(12).fill(1));
  assert.deepEqual(
    medium.scattering({ ray, epoch, illumination: light }).values,
    Array<number>(12).fill(0),
  );
  const absorbing = createMedium(
    sphere.shape.referenceEllipsoid,
    {
      ...atmosphere,
      layers: [
        {
          ...atmosphere.layers[0]!,
          opticalDepth: fraction(0.5),
          singleScatteringAlbedo: fraction(0),
        },
      ],
    },
    1024,
  );
  close(absorbing.transmittance(ray, epoch).values[6]!, Math.exp(-0.5), 1e-6);
  const multiple = solveMultipleScattering(3, 0.95, 0.3, 0.8, 3);
  assert.ok(multiple.some((v) => v > 0));
  assert.deepEqual(solveMultipleScattering(3, 0, 0.3, 0.8, 3), Array<number>(24).fill(0));
});
test('one spectral transport yields Lambert phase, inverse square observer flux and calibrated comparisons', () => {
  const planet = compilePlanet(sphere),
    light = createSolarIllumination({ x: 0, y: 0, z: 149597870700 }, 1),
    observer = { x: 0, y: 0, z: 10000 },
    full = renderPlanet(planet, observer, light, epoch, 64),
    far = renderPlanet(planet, { ...observer, z: 20000 }, light, epoch, 64);
  close(far.spectralIrradiance.values[6]!, full.spectralIrradiance.values[6]! / 4);
  const expected = ((light.spectralIrradiance.values[6]! * 0.3 * 2) / 3) * (10 / 10000) ** 2;
  assert.ok(Math.abs(full.spectralIrradiance.values[6]! / expected - 1) < 0.003);
  const quarter = renderPlanet(planet, { x: 10000, y: 0, z: 0 }, light, epoch, 64);
  assert.ok(
    Math.abs(
      quarter.spectralIrradiance.values[6]! / full.spectralIrradiance.values[6]! - 1 / Math.PI,
    ) < 0.003,
  );
  close(
    sensorSignal(
      { unit: 'W m^-2 sr^-1 nm^-1', values: Array<number>(12).fill(1) },
      { wavelengthsNm: [380, 780], sensitivity: [1, 1], name: 'flat' },
    ),
    400,
  );
  const data = Array<number>(2 * 2 * 12).fill(1),
    comparison = compareObservation(data, {
      epoch,
      observer: { naifId: 399, offsetMeters: { x: 0, y: 0, z: 0 } },
      bodyNaifId: 301,
      filters: [],
      reference: {
        width: 2,
        height: 2,
        radiance: data,
        unit: 'W m^-2 sr^-1 nm^-1',
        pixelSolidAngleSteradians: 0.01,
        provenance: [provenance],
      },
    });
  assert.equal(comparison.relativeSpatialRms, 0);
  close(comparison.diskIntegratedFlux[6]!, 0.04);
});
test('real NAIF SPK state agrees with an independent ephemeris and PCK rotations remain orthogonal', async () => {
  const [binary, pck, lsk] = await Promise.all([
    readFile('public/planetary/kernels/de432s.bsp'),
    readFile('public/planetary/kernels/pck00011.tpc', 'utf8'),
    readFile('public/planetary/kernels/naif0012.tls', 'utf8'),
  ]);
  const spice = new SpiceEphemeris(
    [new SpkKernel(binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength))],
    parsePck(pck),
    new LeapSeconds(lsk),
  );
  const date = new Date('2026-10-06T00:00:00Z'),
    t = spice.leaps.utcToTdb(date),
    moon = spice.state(301, t, 399),
    analytic = GeoVector(Body.Moon, new AstroTime(date), false);
  assert.ok(
    length(
      sub(moon.positionKm, {
        x: analytic.x * 149597870.7,
        y: analytic.y * 149597870.7,
        z: analytic.z * 149597870.7,
      }),
    ) < 30,
  );
  const rotation = spice.planet(301, t).inertialToBody,
    v = { x: 1, y: 2, z: 3 },
    roundtrip = transform(transpose(rotation), transform(rotation, v));
  close(length(sub(v, roundtrip)), 0);
  close(
    dot(transform(rotation, { x: 1, y: 0, z: 0 }), transform(rotation, { x: 0, y: 1, z: 0 })),
    0,
  );
  assert.throws(() => spice.state(301, { ...t, julianDay: 2400000 }));
  assert.ok(t.julianDay - date.getTime() / 86400000 - 2440587.5 > 69 / 86400);
});
test('FITS scaling, band layout and PDS signed half-metre decoding preserve physical samples', () => {
  const header = [
      'SIMPLE  =                    T',
      'BITPIX  =                   16',
      'NAXIS   =                    2',
      'NAXIS1  =                    2',
      'NAXIS2  =                    2',
      'BSCALE  =                  0.5',
      'BZERO   =                 -10',
      'END',
    ]
      .map((v) => v.padEnd(80))
      .join('')
      .padEnd(2880),
    buffer = new ArrayBuffer(5760),
    bytes = new Uint8Array(buffer);
  bytes.set(new TextEncoder().encode(header));
  const view = new DataView(buffer);
  [10, 20, 30, 40].forEach((v, i) => view.setInt16(2880 + i * 2, v));
  assert.deepEqual(decodeFits(buffer).values, [-5, 0, 5, 10]);
  const raw = new ArrayBuffer(8),
    r = new DataView(raw);
  [-2, 0, 2, 4].forEach((v, i) => r.setInt16(i * 2, v, true));
  assert.deepEqual(
    decodeNumericRaster(raw, 'raw', {
      width: 2,
      height: 2,
      channels: 1,
      bits: 16,
      floatingPoint: false,
      signed: true,
      littleEndian: true,
      offsetBytes: 0,
    }).values,
    [-2, 0, 2, 4],
  );
});
