import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import {
  AstroTime,
  Body,
  EclipseKind,
  EquatorFromVector,
  Horizon,
  MoonPhase,
  Observer,
  RotateVector,
  Rotation_EQJ_EQD,
  Rotation_EQJ_HOR,
  SearchLocalSolarEclipse,
  Vector,
} from 'astronomy-engine';
import { MAX_DATE, MIN_DATE, SimulationClock } from '../src/runtime/state/clock.ts';
import {
  BODY_CONFIG,
  LOCATIONS,
  calculateBodies,
  calculateNightEvents,
  equatorialDirection,
  equatorialToHorizontalMatrix,
  localSiderealHours,
  validateLocation,
} from '../src/science/astronomy/ephemeris.ts';
import type { BodyPosition, ObserverLocation } from '../src/science/astronomy/ephemeris.ts';
import { horizontalDirection } from '../src/observation/pipeline/model.ts';

const kyiv: ObserverLocation = {
  name: 'Kyiv',
  latitude: 50.4501,
  longitude: 30.5234,
  elevation: 179,
};
const sydney: ObserverLocation = {
  name: 'Sydney',
  latitude: -33.8688,
  longitude: 151.2093,
  elevation: 58,
};
const degrees = 180 / Math.PI;

function close(actual: number, expected: number, tolerance = 1e-10) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} differs from ${expected} by more than ${tolerance}`,
  );
}

/** The public matrix is row-major; Three.js Matrix4.set consumes this layout. */
function transform(matrix: number[], v: { x: number; y: number; z: number }) {
  return {
    x: matrix[0]! * v.x + matrix[1]! * v.y + matrix[2]! * v.z,
    y: matrix[4]! * v.x + matrix[5]! * v.y + matrix[6]! * v.z,
    z: matrix[8]! * v.x + matrix[9]! * v.y + matrix[10]! * v.z,
  };
}

function bodyAt(bodies: BodyPosition[], id: Body) {
  const body = bodies.find((body) => body.id === id);
  assert.ok(body, `Missing ${id}`);
  return body;
}

function separation(a: BodyPosition, b: BodyPosition) {
  const altA = a.altitude / degrees;
  const altB = b.altitude / degrees;
  const deltaAz = (a.azimuth - b.azimuth) / degrees;
  return Math.acos(
    Math.max(
      -1,
      Math.min(
        1,
        Math.sin(altA) * Math.sin(altB) + Math.cos(altA) * Math.cos(altB) * Math.cos(deltaAz),
      ),
    ),
  );
}

describe('UTC simulation clock', () => {
  it('crosses UTC midnight and a leap day at real-time speed', () => {
    const clock = new SimulationClock(new Date('2024-02-28T23:59:59.500Z'));
    assert.equal(clock.advance(1).toISOString(), '2024-02-29T00:00:00.500Z');
    assert.equal(clock.advance(86400).toISOString(), '2024-03-01T00:00:00.500Z');
  });

  it('integrates accelerated and reversed time from elapsed seconds', () => {
    const clock = new SimulationClock(new Date('2026-10-03T00:00:00Z'));
    clock.setSpeed(3600);
    assert.equal(clock.advance(2).toISOString(), '2026-10-03T02:00:00.000Z');
    clock.setSpeed(-3600);
    assert.equal(clock.advance(3).toISOString(), '2026-10-02T23:00:00.000Z');
  });

  it('does not advance while paused and returns defensive date copies', () => {
    const start = new Date('2026-10-03T20:00:00Z');
    const clock = new SimulationClock(start);
    start.setUTCFullYear(2000);
    clock.setSpeed(0);
    clock.advance(100000);
    const exposed = clock.date;
    exposed.setUTCFullYear(2001);
    assert.equal(clock.date.toISOString(), '2026-10-03T20:00:00.000Z');
  });

  it('gives the same instant for different frame partitions', () => {
    const initial = new Date('2026-10-03T20:00:00Z');
    const whole = new SimulationClock(initial);
    const frames = new SimulationClock(initial);
    whole.setSpeed(600);
    frames.setSpeed(600);
    whole.advance(1);
    for (let i = 0; i < 100; i++) frames.advance(0.01);
    close(frames.date.getTime(), whole.date.getTime(), 1);
  });

  it('stops at the supported date limits in either direction', () => {
    const clock = new SimulationClock(new Date(MAX_DATE - 1000));
    clock.setSpeed(86400);
    assert.equal(clock.advance(1).getTime(), MAX_DATE);
    assert.equal(clock.speed, 0);
    clock.setDate(new Date(MIN_DATE + 1000));
    clock.setSpeed(-86400);
    assert.equal(clock.advance(1).getTime(), MIN_DATE);
    assert.equal(clock.speed, 0);
  });

  it('rejects invalid input without corrupting the previous instant or rate', () => {
    const clock = new SimulationClock(new Date('2026-10-03T20:00:00Z'));
    const instant = clock.date.getTime();
    for (const date of [new Date(NaN), new Date(MIN_DATE - 1), new Date(MAX_DATE + 1)]) {
      assert.throws(() => clock.setDate(date), RangeError);
      assert.equal(clock.date.getTime(), instant);
    }
    for (const rate of [NaN, Infinity, -Infinity, 86401]) {
      assert.throws(() => clock.setSpeed(rate), RangeError);
      assert.equal(clock.speed, 1);
    }
    for (const seconds of [-1, NaN, Infinity]) {
      assert.throws(() => clock.advance(seconds), RangeError);
      assert.equal(clock.date.getTime(), instant);
    }
  });
});

describe('observation geometry', () => {
  it('maps Astronomy Engine north/west/up to scene east/up/south without transposing', () => {
    for (const location of [kyiv, sydney]) {
      const observer = new Observer(location.latitude, location.longitude, location.elevation);
      for (const iso of ['2000-01-01T12:00:00Z', '2026-10-03T20:00:00Z']) {
        const date = new Date(iso);
        const matrix = equatorialToHorizontalMatrix(date, location);
        assert.equal(matrix.length, 16);
        for (const [ra, dec] of [
          [0, 0],
          [6, 0],
          [12, 30],
          [6.75248, -16.7161],
          [0, 90],
        ]) {
          const unit = equatorialDirection(ra!, dec!);
          const reference = RotateVector(
            Rotation_EQJ_HOR(date, observer),
            new Vector(unit.x, unit.y, unit.z, new AstroTime(date)),
          );
          const local = transform(matrix, unit);
          close(local.x, -reference.y);
          close(local.y, reference.z);
          close(local.z, -reference.x);
          close(Math.hypot(local.x, local.y, local.z), 1);
        }
      }
    }
  });

  it('agrees with independent Horizon azimuth/altitude after J2000-to-date precession', () => {
    const date = new Date('2026-10-03T20:00:00Z');
    for (const location of [kyiv, sydney]) {
      const observer = new Observer(location.latitude, location.longitude, location.elevation);
      const unit = equatorialDirection(6.75248, -16.7161); // Sirius J2000 direction.
      const input = new Vector(unit.x, unit.y, unit.z, new AstroTime(date));
      const ofDate = EquatorFromVector(RotateVector(Rotation_EQJ_EQD(date), input));
      const horizon = Horizon(date, observer, ofDate.ra, ofDate.dec, '');
      const local = transform(equatorialToHorizontalMatrix(date, location), unit);
      const az = horizon.azimuth / degrees;
      const alt = horizon.altitude / degrees;
      close(local.x, Math.cos(alt) * Math.sin(az), 1e-9);
      close(local.y, Math.sin(alt), 1e-9);
      close(local.z, -Math.cos(alt) * Math.cos(az), 1e-9);
    }
  });

  it('projects east to the right when facing north without mirroring the sky', () => {
    const camera = new PerspectiveCamera(90, 1, 0.01, 10);
    camera.up.set(0, 1, 0);
    const north = horizontalDirection(0, 0);
    camera.lookAt(north.x, north.y, north.z);
    camera.updateMatrixWorld();
    const screenX = (azimuth: number) => {
      const local = horizontalDirection(azimuth, 0);
      return new Vector3(local.x, local.y, local.z).project(camera).x;
    };
    assert.ok(screenX(45) > 0, 'Northeast must appear on the right of north');
    assert.ok(screenX(315) < 0, 'Northwest must appear on the left of north');
    close(screenX(0), 0);
    // This sign also protects the handedness of catalogue constellations.
    const m = equatorialToHorizontalMatrix(new Date('2026-10-03T21:00:00Z'), kyiv);
    const determinant =
      m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) -
      m[1]! * (m[4]! * m[10]! - m[6]! * m[8]!) +
      m[2]! * (m[4]! * m[9]! - m[5]! * m[8]!);
    close(determinant, 1);
  });

  it('moves stars with Earth rotation and returns after one sidereal day', () => {
    const instant = Date.parse('2026-10-03T20:00:00Z');
    const sirius = equatorialDirection(6.75248, -16.7161);
    const at = (milliseconds: number) =>
      transform(equatorialToHorizontalMatrix(new Date(milliseconds), kyiv), sirius);
    const start = at(instant);
    const hour = at(instant + 3600000);
    const siderealDay = at(instant + 86164091);
    assert.ok(
      Math.hypot(hour.x - start.x, hour.y - start.y, hour.z - start.z) > 0.2,
      'A fixed catalogue direction must move substantially in an hour',
    );
    assert.ok(
      Math.hypot(siderealDay.x - start.x, siderealDay.y - start.y, siderealDay.z - start.z) < 1e-5,
      'The sky should nearly repeat after 23h56m4.091s, allowing precession/nutation',
    );
  });

  it('produces finite, bounded topocentric bodies in both hemispheres', () => {
    for (const location of [kyiv, sydney, ...LOCATIONS]) {
      const bodies = calculateBodies(new Date('2026-10-03T20:00:00Z'), location);
      assert.equal(bodies.length, BODY_CONFIG.length);
      for (const body of bodies) {
        for (const key of [
          'azimuth',
          'altitude',
          'ra',
          'dec',
          'distanceAu',
          'magnitude',
          'illumination',
          'angularRadius',
        ] as const) {
          assert.ok(
            Number.isFinite(body[key]),
            `${location.name} ${body.id}.${key} must be finite`,
          );
        }
        assert.ok(body.azimuth >= 0 && body.azimuth < 360);
        assert.ok(body.altitude >= -90 && body.altitude <= 90);
        assert.ok(body.distanceAu > 0);
        assert.ok(body.illumination >= 0 && body.illumination <= 1);
        assert.ok(body.angularRadius > 0 && body.angularRadius < Math.PI / 2);
      }
    }
  });

  it('changes local Moon geometry when the observer moves to another hemisphere', () => {
    const date = new Date('2026-10-03T20:00:00Z');
    const north = bodyAt(calculateBodies(date, kyiv, false), Body.Moon);
    const south = bodyAt(calculateBodies(date, sydney, false), Body.Moon);
    assert.ok(Math.abs(north.altitude - south.altitude) > 10);
    assert.notEqual(north.distanceAu, south.distanceAu); // Topocentric lunar parallax.
  });

  it('uses a physically sized lunar disc, about half a degree across', () => {
    const sizes = ['2024-04-08T18:00:00Z', '2024-04-23T23:49:00Z', '2026-10-03T20:00:00Z'].map(
      (iso) =>
        bodyAt(calculateBodies(new Date(iso), kyiv, false), Body.Moon).angularRadius * 2 * degrees,
    );
    for (const diameter of sizes)
      assert.ok(diameter > 0.45 && diameter < 0.6, `Lunar diameter is ${diameter}°`);
    assert.ok(
      Math.max(...sizes) - Math.min(...sizes) > 0.01,
      'Apparent diameter must vary with distance',
    );
  });

  it('advances the lunar phase from new Moon through first quarter to full Moon', () => {
    const dates = ['2024-04-08T18:17:00Z', '2024-04-15T19:13:00Z', '2024-04-23T23:49:00Z'].map(
      (iso) => new Date(iso),
    );
    const fractions = dates.map(
      (date) => bodyAt(calculateBodies(date, kyiv, false), Body.Moon).illumination,
    );
    assert.ok(fractions[0]! < 0.001);
    assert.ok(fractions[1]! > 0.48 && fractions[1]! < 0.52);
    assert.ok(fractions[2]! > 0.999);
    close(MoonPhase(dates[1]!), 90, 0.1);
    close(MoonPhase(dates[2]!), 180, 0.1);
  });

  it('places the Moon over the Sun at Dallas totality on 8 April 2024', () => {
    const dallas: ObserverLocation = {
      name: 'Dallas',
      latitude: 32.7767,
      longitude: -96.797,
      elevation: 130,
    };
    const eclipse = SearchLocalSolarEclipse(
      new Date('2024-04-01T00:00:00Z'),
      new Observer(dallas.latitude, dallas.longitude, dallas.elevation),
    );
    assert.equal(eclipse.kind, EclipseKind.Total);
    assert.equal(eclipse.peak.time.date.toISOString().slice(0, 10), '2024-04-08');
    const bodies = calculateBodies(eclipse.peak.time.date, dallas, false);
    const sun = bodyAt(bodies, Body.Sun);
    const moon = bodyAt(bodies, Body.Moon);
    assert.ok(sun.altitude > 60, 'Totality should be observable above the horizon');
    assert.ok(moon.angularRadius > sun.angularRadius);
    assert.ok(
      separation(sun, moon) < moon.angularRadius - sun.angularRadius,
      'Moon must cover the whole solar disc',
    );
    const hourLater = calculateBodies(
      new Date(eclipse.peak.time.date.getTime() + 3600000),
      dallas,
      false,
    );
    const laterSun = bodyAt(hourLater, Body.Sun);
    const laterMoon = bodyAt(hourLater, Body.Moon);
    assert.ok(
      separation(laterSun, laterMoon) > laterMoon.angularRadius - laterSun.angularRadius,
      'Totality must not persist for an hour',
    );
  });

  it("wraps local sidereal time and reflects the observer's longitude", () => {
    const date = new Date('2026-10-03T20:00:00Z');
    const greenwich = localSiderealHours(date, { ...kyiv, longitude: 0 });
    const east = localSiderealHours(date, { ...kyiv, longitude: 90 });
    close((east - greenwich + 24) % 24, 6);
    for (const location of [kyiv, sydney]) {
      const hours = localSiderealHours(date, location);
      assert.ok(hours >= 0 && hours < 24);
    }
  });

  it('reports future night events and handles the polar summer without invented sunsets', () => {
    const date = new Date('2026-10-03T12:00:00Z');
    const events = calculateNightEvents(date, kyiv);
    for (const event of [events.sunset, events.sunrise, events.darkness]) {
      assert.ok(event instanceof Date);
      assert.ok(event.getTime() >= date.getTime());
      assert.ok(event.getTime() <= date.getTime() + 48 * 3600000);
    }
    const polar = calculateNightEvents(new Date('2026-06-21T00:00:00Z'), {
      name: 'North Pole',
      latitude: 90,
      longitude: 0,
      elevation: 0,
    });
    assert.deepEqual(polar, { sunset: null, sunrise: null, darkness: null });
  });

  it('validates coordinates and copies accepted locations', () => {
    const accepted = validateLocation(kyiv);
    assert.deepEqual(accepted, kyiv);
    assert.notEqual(accepted, kyiv);
    for (const invalid of [
      { ...kyiv, latitude: 90.01 },
      { ...kyiv, longitude: -180.01 },
      { ...kyiv, elevation: 10001 },
      { ...kyiv, elevation: -501 },
      { ...kyiv, latitude: NaN },
    ])
      assert.throws(() => validateLocation(invalid), RangeError);
  });
});
