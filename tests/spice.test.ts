import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SpkKernel,
  SpiceEphemeris,
  LeapSeconds,
  parsePck,
  pckOrientation,
} from '../src/engine/planetary/spice.ts';
import { bodyRotation } from '../src/engine/planetary/rotation.ts';
import { readFile } from 'node:fs/promises';
import { Body } from 'astronomy-engine';
import { calculateBodyEphemerides } from '../src/engine/astronomy/ephemeris.ts';
import { planetWorldState } from '../src/engine/planetary/world.ts';
import { length, sub, transform } from '../src/shared/vector.ts';
import { createObservationSampler } from '../src/engine/observation/model.ts';

const close = (actual: number, expected: number, tolerance = 1e-12) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

const lsk = String.raw`\begindata
DELTET/DELTA_T_A = 40
DELTET/K = 2D-1
DELTET/EB = 0.1
DELTET/M = ( 0.5 0.001 )
DELTET/DELTA_AT = ( 30, @1999-JAN-1 31, @2000-JAN-1 )
\begintext`;

// Two records, with explicit coefficient groups and a shared boundary at t=0.
function kernel(type: number, little: boolean, target = 301, center = 0): ArrayBuffer {
  const buffer = new ArrayBuffer(4096);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) =>
    new Uint8Array(buffer, offset, value.length).set(new TextEncoder().encode(value));
  const int = (offset: number, value: number) => view.setInt32(offset, value, little);
  const double = (offset: number, value: number) => view.setFloat64(offset, value, little);
  text(0, 'DAF/SPK ');
  text(88, little ? 'LTL-IEEE' : 'BIG-IEEE');
  int(8, 2);
  int(12, 6);
  int(76, 2);
  double(1040, 1);
  const summary = 1048;
  double(summary, -10);
  double(summary + 8, 10);
  [target, center, 1, type, 385].forEach((value, i) => int(summary + 16 + i * 4, value));
  const groups = type === 2 ? 3 : 6;
  const size = 2 + groups * 3;
  int(summary + 36, 385 + 2 * size + 3);
  let address = 385;
  const word = (value: number) => double((address++ - 1) * 8, value);
  for (const midpoint of [-5, 5]) {
    word(midpoint);
    word(5);
    for (let i = 0; i < groups; i++) {
      word(i + 1);
      word(2);
      word(3);
    }
  }
  [-10, 10, size, 2].forEach(word);
  return buffer;
}

for (const type of [2, 3]) {
  for (const little of [true, false]) {
    test(`SPK type ${type}, ${little ? 'little' : 'big'} endian evaluates values and velocities`, () => {
      const spk = new SpkKernel(kernel(type, little));
      for (const seconds of [-10, -5, -2.5, 0, 5, 10]) {
        const segment = spk.segment(301, seconds)!;
        const x = (seconds - (seconds < 0 ? -5 : 5)) / 5;
        const state = spk.evaluate(segment, seconds);
        const polynomial = (constant: number) => constant + 2 * x + 3 * (2 * x * x - 1);
        close(state.positionKm.x, polynomial(1));
        close(state.positionKm.y, polynomial(2));
        close(state.positionKm.z, polynomial(3));
        close(state.velocityKmPerSecond.x, type === 2 ? (2 + 12 * x) / 5 : polynomial(4));
        close(state.velocityKmPerSecond.y, type === 2 ? (2 + 12 * x) / 5 : polynomial(5));
        close(state.velocityKmPerSecond.z, type === 2 ? (2 + 12 * x) / 5 : polynomial(6));
      }
      assert.equal(spk.segment(301, 11), undefined);
      assert.throws(() => spk.evaluate(spk.segments[0]!, 11), RangeError);
    });
  }
}

test('SPK rejects non-finite directory intervals', () => {
  const buffer = kernel(2, true);
  new DataView(buffer).setFloat64((385 + 22 + 1 - 1) * 8, Infinity, true);
  assert.throws(() => new SpkKernel(buffer), /directory/);
});

test('later SPK segments and kernels take priority for overlapping coverage', () => {
  const buffer = kernel(2, true);
  new Uint8Array(buffer, 1088, 40).set(new Uint8Array(buffer, 1048, 40));
  const view = new DataView(buffer);
  view.setFloat64(1040, 2, true);
  view.setInt32(1088 + 20, 399, true);
  assert.equal(new SpkKernel(buffer).segment(301, 0)!.center, 399);

  const earlier = new SpkKernel(kernel(2, true));
  const later = new SpkKernel(kernel(3, true));
  const epoch = { scale: 'TDB' as const, julianDay: 2451545 };
  const ephemeris = new SpiceEphemeris([earlier, later], new Map(), new LeapSeconds(lsk));
  assert.deepEqual(ephemeris.state(301, epoch), later.evaluate(later.segment(301, 0)!, 0));
});

test('PCK phases use the declared polynomial degree and separate periodic terms', () => {
  for (const degree of [1, 2, 3]) {
    const coefficients = degree === 1 ? [10, 20] : degree === 2 ? [10, 20, 30] : [10, 20, 30, 40];
    const pool = parsePck(String.raw`\begindata
BODY499_POLE_RA = ( 5 0 0 )
BODY499_POLE_DEC = ( 60 0 0 )
BODY499_PM = ( 15 0 0 )
BODY4_MAX_PHASE_DEGREE = ${degree}
BODY4_NUT_PREC_ANGLES = ( ${coefficients.join(' ')} ${coefficients.map((v) => v * 2).join(' ')} )
BODY499_NUT_PREC_RA = ( 2 3 )
BODY499_NUT_PREC_DEC = ( 4 5 )
BODY499_NUT_PREC_PM = ( 6 7 )
\begintext`);
    const phase =
      (coefficients.reduce((sum, value, i) => sum + value * 0.5 ** i, 0) * Math.PI) / 180;
    const expected = bodyRotation(
      5 + 2 * Math.sin(phase) + 3 * Math.sin(2 * phase),
      60 + 4 * Math.cos(phase) + 5 * Math.cos(2 * phase),
      15 + 6 * Math.sin(phase) + 7 * Math.sin(2 * phase),
    );
    const actual = pckOrientation(pool, 499, { scale: 'TDB', julianDay: 2451545 + 18262.5 });
    actual.forEach((value, i) => close(value, expected[i]!));
  }
});

test('LSK constants and leap boundaries determine the implicit TDB correction', () => {
  const leaps = new LeapSeconds(lsk);
  for (const date of [new Date('1999-12-31T23:59:59Z'), new Date('2000-01-01T12:00:00Z')]) {
    const offset = date.getUTCFullYear() === 1999 ? 30 : 31;
    const tt = (date.getTime() - Date.UTC(2000, 0, 1, 12)) / 1000 + offset + 40;
    const tdb = (leaps.utcToTdb(date).julianDay - 2451545) * 86400;
    const anomaly = 0.5 + 0.001 * tdb;
    close(tdb - tt, 0.2 * Math.sin(anomaly + 0.1 * Math.sin(anomaly)), 3e-5);
  }
  assert.throws(() => leaps.utcToTdb(new Date('1998-01-01')), RangeError);
  assert.throws(() => leaps.utcToTdb(new Date(NaN)), RangeError);
  assert.throws(() => new LeapSeconds(lsk.replace('DELTET/K = 2D-1', '')), /LSK K/);
});

test('SPK center chains reuse shared centers and detect cycles', () => {
  const center = new SpkKernel(kernel(2, true, 3));
  const moon = new SpkKernel(kernel(2, true, 301, 3));
  const earth = new SpkKernel(kernel(2, true, 399, 3));
  let calls = 0;
  const evaluate = center.evaluate.bind(center);
  center.evaluate = (segment, seconds) => {
    calls++;
    return evaluate(segment, seconds);
  };
  const ephemeris = new SpiceEphemeris([center, moon, earth], new Map(), new LeapSeconds(lsk));
  assert.deepEqual(ephemeris.state(301, { scale: 'TDB', julianDay: 2451545 }, 399), {
    positionKm: { x: 0, y: 0, z: 0 },
    velocityKmPerSecond: { x: 0, y: 0, z: 0 },
  });
  assert.equal(calls, 1);
  const cyclic = new SpiceEphemeris(
    [new SpkKernel(kernel(2, true, 3, 301)), moon],
    new Map(),
    new LeapSeconds(lsk),
  );
  assert.throws(() => cyclic.state(301, { scale: 'TDB', julianDay: 2451545 }), /Cyclic/);
});

test('UTC to SPK to body/local observer geometry agrees with independent topocentric ephemerides', async () => {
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
  const location = { name: 'Kyiv reference', latitude: 50.45, longitude: 30.52, elevation: 179 };
  for (const iso of ['2000-01-01T12:00:00Z', '2017-01-01T00:00:00Z', '2026-10-06T00:00:00Z']) {
    const date = new Date(iso),
      actual = calculateBodyEphemerides(date, location, spice),
      independent = calculateBodyEphemerides(date, location);
    for (let i = 0; i < actual.length; i++) {
      const a = actual[i]!,
        b = independent[i]!;
      assert.ok(a.physical);
      const direction = (ra: number, dec: number) => ({
        x: Math.cos((dec * Math.PI) / 180) * Math.cos((ra * Math.PI) / 12),
        y: Math.cos((dec * Math.PI) / 180) * Math.sin((ra * Math.PI) / 12),
        z: Math.sin((dec * Math.PI) / 180),
      });
      const separation = length(sub(direction(a.ra, a.dec), direction(b.ra, b.dec)));
      // Astronomy Engine is independent and includes stellar aberration. This
      // 60 arcsecond envelope is a model comparison, not a CSPICE precision claim.
      assert.ok(
        separation < (60 * Math.PI) / (180 * 3600),
        `${iso} ${a.name}: angular residual ${separation}`,
      );
      assert.ok(
        Math.abs(a.distanceAu / b.distanceAu - 1) < 2e-4,
        `${iso} ${a.name}: distance residual`,
      );
      assert.equal(a.physical.provider, 'NAIF SPK/PCK/LSK');
      if (a.id === Body.Mars)
        assert.ok(a.physical.assumptions.some((value) => value.includes('barycenter')));
      const world = planetWorldState(
        a.name,
        a.physical,
        [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      );
      if (world) {
        const observer = transform(world.bodyToLocal, world.observer);
        close(length(observer) / (a.distanceAu * 149597870700), 1, 1e-10);
      }
    }
  }
  const unsupported = kernel(2, true, 10);
  new DataView(unsupported).setInt32(1048 + 24, 2, true);
  const broken = new SpiceEphemeris(
    [new SpkKernel(kernel(2, true, 399)), new SpkKernel(unsupported)],
    parsePck(pck),
    new LeapSeconds(lsk),
  );
  assert.throws(
    () => calculateBodyEphemerides(new Date('2000-01-01T11:58:55.816Z'), location, broken),
    /Unsupported SPK/,
  );
  const sampler = createObservationSampler();
  sampler.setSpice(spice);
  for (const iso of ['1930-01-01T00:00:00Z', '2051-01-01T00:00:00Z']) {
    const frame = sampler(new Date(iso), location, false);
    assert.ok(
      frame.radiators
        .filter((r) => r.planet)
        .every((r) => r.planet!.provider.includes('Astronomy Engine')),
    );
  }
  sampler.setSpice(broken);
  assert.throws(
    () => sampler(new Date('2000-01-01T11:58:55.816Z'), location, false),
    /Unsupported SPK/,
  );
  assert.throws(() => spice.state(399, { scale: 'TDB', julianDay: NaN }), /finite TDB/);
  assert.deepEqual(spice.state(12345, { scale: 'TDB', julianDay: 2451545 }, 12345), {
    positionKm: { x: 0, y: 0, z: 0 },
    velocityKmPerSecond: { x: 0, y: 0, z: 0 },
  });
});
