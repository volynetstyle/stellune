import { expect, it } from 'vitest';
import { FIXTURES } from '../checks/surface-fixtures.ts';
import { samples, type Scene } from '../checks/surface-oracle.ts';
import { PLANETS } from '../src/astro/bodies.ts';
import { observeSky, type Sky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { cross, DEG, dot, unit, type Mat3, type Vec3 } from '../src/astro/vec.ts';
import { createShape, shapeInto, type Surface } from '../src/physics/surface.ts';
import { packTerms, TERM_FLOATS } from '../src/render/bodies.ts';
import { createLighting, updateLighting } from '../src/render/state.ts';
import { loadEphemeris } from './helpers.ts';

const DIRECTION: Vec3 = [0, 1, 0];
const sunAt = (phase: number): Vec3 => [Math.sin(phase), -Math.cos(phase), 0];
function pose(tilt: number, roll: number): Mat3 {
  const z = unit([Math.cos(tilt) * Math.sin(roll), -Math.sin(tilt), Math.cos(tilt) * Math.cos(roll)]);
  const a = unit(cross([1, 0, 0], z));
  return [a, cross(z, a), z];
}
const shape = (phase: number, flat = 1, surface?: Surface, axes = pose(0.4, 0.3)) =>
  shapeInto(createShape(), DIRECTION, sunAt(phase), axes, flat, surface);

it('integrates a Lambert sphere to its closed form from full phase to a hairline crescent', () => {
  for (const degrees of [0, 1e-7, 30, 90, 150, 175, 179, 179.9]) {
    const g = degrees * DEG,
      s = shape(g);
    const exact = (2 / 3) * ((Math.PI - g) * Math.cos(g) + Math.sin(g));
    expect(s.inverseIntegral * exact).toBeCloseTo(1, 6);
    // At half phase u alone lights it: ∫ u² over half the disc is π / 8.
    if (degrees === 90) expect(s.centreU).toBeCloseTo((3 * Math.PI) / 16, 7);
    expect(s.centreV).toBeCloseTo(0, 12);
  }
});

it('gives no light to a body lit from behind', () => {
  expect(shape(Math.PI).inverseIntegral).toBe(0);
});

it('integrates a disc of even radiance to its area', () => {
  const s = shape(1, 1, FIXTURES.uniform);
  expect(s.inverseIntegral).toBeCloseTo(1 / Math.PI, 8);
  expect(s.variance).toBeCloseTo(0.25, 6);
});

it('maps a spheroid onto the ellipse of its silhouette', () => {
  for (const tilt of [0, 0.75, Math.PI / 2]) {
    const flat = 0.7,
      s = shape(1.2, flat, undefined, pose(tilt, 0.3));
    // Area of the image of the unit disc against the projected spheroid's √(a²b² cos² + a⁴ sin²) of the pole's lean.
    const area = Math.abs(s.axisU[0] * s.axisV[2] - s.axisU[2] * s.axisV[0]);
    expect(area).toBeCloseTo(Math.sqrt((flat * Math.cos(tilt)) ** 2 + Math.sin(tilt) ** 2), 10);
    for (const axis of [s.axisU, s.axisV]) expect(dot(axis, DIRECTION)).toBeCloseTo(0, 12);
  }
});

it('agrees with a ray traced spheroid on the integral, the photocentre and the variance', () => {
  for (const [phase, flat, surface] of [
    [0.1, 0.94, undefined],
    [2.2, 1, undefined],
    [1.3, 0.7, undefined],
    [2.6, 0.85, undefined],
    [0.14, 0.935, { ...FIXTURES.jupiter, waves: FIXTURES.jupiter.waves.slice(0, 2) }],
  ] as const) {
    const axes = pose(0.4, 0.3),
      s = shape(phase, flat, surface, axes);
    const scene: Scene = {
      direction: DIRECTION,
      right: [1, 0, 0],
      up: [0, 0, 1],
      toSun: sunAt(phase),
      enuToBody: axes,
      flat,
      surface,
      r: 1,
      alpha: 1,
      reach: 1,
    };
    const { light, total } = samples(scene, 64);
    let x = 0,
      y = 0,
      square = 0;
    for (let i = 0; i < light.length; i += 3) {
      x += light[i]! * light[i + 2]!;
      y += light[i + 1]! * light[i + 2]!;
      square += (light[i]! ** 2 + light[i + 1]! ** 2) * light[i + 2]!;
    }
    // The oracle integrates over the sky, the shape over the unit disc.
    const area = Math.abs(s.axisU[0] * s.axisV[2] - s.axisU[2] * s.axisV[0]);
    expect((total * s.inverseIntegral) / area).toBeCloseTo(1, 4);
    expect(s.centreU * s.axisU[0] + s.centreV * s.axisV[0]).toBeCloseTo(x, 4);
    expect(s.centreU * s.axisU[2] + s.centreV * s.axisV[2]).toBeCloseTo(y, 4);
    // `variance` is isotropic in the disc's axes: exact for the trace on a sphere.
    if (flat === 1) expect((square - x * x - y * y) / 2).toBeCloseTo(s.variance, 4);
  }
});

it('leaves waves too fine for the integral out of it, and moves terms with time', () => {
  const plain = shape(0.2),
    km = shape(0.2, 1, { id: 'fine', waves: [{ k: [2e5, 0, 4e5], amplitude: 0.5, phase: 0 }], spots: [] });
  expect(km.inverseIntegral).toBeCloseTo(plain.inverseIntegral, 6);
  const moving: Surface = { id: 'moving', waves: [{ k: [0, 0, 3], amplitude: 0.4, phase: 0.1, rate: 2 }], spots: [] };
  const later = shapeInto(createShape(), DIRECTION, sunAt(0.2), pose(0.4, 0.3), 1, moving, 1);
  const shifted = shape(0.2, 1, { ...moving, waves: [{ ...moving.waves[0]!, phase: 2.1 }] });
  expect(later.inverseIntegral).toBeCloseTo(shifted.inverseIntegral, 12);
});

it('packs terms from coarse to fine and refuses a surface that could shine negatively', () => {
  const out = new Float32Array(5 * TERM_FLOATS),
    surface: Surface = {
      id: 'mixed',
      waves: [
        { k: [0, 0, 9], amplitude: 0.1, phase: -1 },
        { k: [3, 0, 4], amplitude: -0.2, phase: 0.5, rate: 1 },
      ],
      spots: [
        { centre: [0, 0, 2], east: 0.1, north: 0.2, amplitude: -0.3 },
        { centre: [1, 0, 0], east: 0.5, north: 0.5, amplitude: 4 },
      ],
    };
  packTerms(out, 1, surface, 1);
  const row = (i: number) => [...out.subarray((i + 1) * TERM_FLOATS, (i + 2) * TERM_FLOATS)];
  expect([...out.subarray(0, TERM_FLOATS)]).toEqual(Array(TERM_FLOATS).fill(0));
  expect(row(0)).toEqual([3, 0, 4, Math.fround(-0.2), Math.fround(1.5), 5, 0, 0]);
  expect(row(1)[4]).toBeCloseTo(2 * Math.PI - 1, 6);
  expect(row(2)).toEqual([1, 0, 0, 4, 2, 2, 2, 0]);
  expect(row(3)).toEqual([0, 0, 1, Math.fround(-0.3), 10, 5, 10, 0]);
  expect(() => packTerms(out, 0, { ...surface, waves: [{ k: [1, 0, 0], amplitude: 0.8, phase: 0 }] }, 0)).toThrow(
    /negative/,
  );
});

// ---- ownership of observations (spec/architecture.md, section 3)
function references(value: unknown, found = new Set<object>()) {
  if (value && typeof value === 'object' && !found.has(value)) {
    found.add(value);
    for (const v of Object.values(value)) references(v, found);
  }
  return found;
}

it('never changes a published sky, and shares only its site between observations', async () => {
  const ephemeris = loadEphemeris(),
    site = { latitude: 50, longitude: 30, height: 100 },
    time = Date.UTC(2026, 7, 28);
  await ephemeris.prepare(instant(time).tdbSec);
  const map = { width: 1, height: 1, luminance: new Float32Array([1]) };
  const at = (hours: number, s = site): Sky => observeSky(ephemeris, s, time + hours * 3.6e6);
  const a = at(0),
    copy = structuredClone(a),
    l = updateLighting(createLighting(), a, map);
  const lit = structuredClone({ ...l, sky: undefined, moonPhotometry: undefined });
  const version = l.version;
  const b = at(7, { ...site, latitude: -35 });
  updateLighting(l, b, map);
  expect(a).toEqual(copy);
  const shared = [...references(a)].filter((o) => references(b).has(o));
  expect(shared).toEqual([]);
  // A → B → A: the same light, a new generation. Nothing derived from the first A may pass for current.
  const again = at(0);
  expect(again).not.toBe(a);
  expect(again).toEqual(copy);
  updateLighting(l, again, map);
  expect(l.version).toBe(version + 2);
  expect({ ...l, sky: undefined, moonPhotometry: undefined, version }).toEqual(lit);
  // What the lighting derives is its own. The shape must not write through to the sky.
  for (const [i, p] of l.planets.entries()) {
    const own = references(p.shape);
    for (const o of references(again.planets[i])) expect(own.has(o)).toBe(false);
  }
  expect(l.planets).toHaveLength(PLANETS.length);
});
