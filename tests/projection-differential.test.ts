import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CertifiedProjectionFloat64,
  CERTIFIED_RADIAL,
  CERTIFIED_NONRADIAL,
} from '../src/projection/certificates/certified.ts';
import {
  projectionDifferential,
  singularValues,
} from '../src/projection/distortion/differential.ts';
import { angularPlaneScale } from '../src/projection/models.ts';
import { DEFAULT_CAMERA, screenToSky, skyToScreen } from '../src/projection/observerCamera.ts';
import type { Vec3 } from '../src/projection/certificates/certified.ts';

const relative = (actual: number, expected: number, tolerance = 1e-8) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `${actual} != ${expected}`,
  );

test('diagnostic circular calibration reproduces the actual rectangular camera mapping', () => {
  const viewport = { width: 1200, height: 800 },
    aspect = viewport.width / viewport.height;
  const R = (viewport.height * Math.hypot(aspect, 1)) / 2;
  for (const fov of [120, 150, 170]) {
    const base = {
      ...DEFAULT_CAMERA,
      azimuthRad: 0,
      altitudeRad: 0,
      rollRad: 0,
      projection: 'stereographic' as const,
      fovRad: (fov * Math.PI) / 180,
    };
    for (const pixel of [
      { x: 600, y: 400 },
      { x: 200, y: 100 },
      { x: 1190, y: 790 },
    ]) {
      const enu = screenToSky(base, viewport, pixel);
      const ray: Vec3 = [enu[0], enu[2], enu[1]];
      for (const projection of ['stereographic', 'certified'] as const) {
        const params = {
          halfFovTan:
            (angularPlaneScale(base.fovRad, projection, aspect) * Math.hypot(aspect, 1)) / 2,
          radius: R,
          radialParameter: projection === 'certified' ? CERTIFIED_RADIAL : 0,
          nonradialParameter: projection === 'certified' ? CERTIFIED_NONRADIAL : 0,
          inverseSteps: 40,
        };
        const result = projectionDifferential(ray, params)!;
        const actual = skyToScreen({ ...base, projection }, viewport, enu)!;
        relative(result.pixel[0] + viewport.width / 2, actual.x);
        relative(viewport.height / 2 - result.pixel[1], actual.y);
      }
    }
  }
});

test('singular values retain isotropy, rotations, unequal scales and orientation', () => {
  for (const j of [
    [3, 0, 0, 3],
    [0, -3, 3, 0],
  ] as const) {
    const s = singularValues(j);
    relative(s.sigmaMin, 3);
    relative(s.sigmaMax, 3);
    relative(s.determinant, 9);
  }
  const unequal = singularValues([1e8, 0, 0, 1e-8]);
  relative(unequal.sigmaMin, 1e-8, 1e-15);
  relative(unequal.sigmaMax, 1e8);
  assert.equal(singularValues([1, 0, 0, -1]).determinant, -1);
});

test('analytic spherical Jacobian agrees with independent geodesic finite differences', () => {
  const R = 500;
  for (const fov of [0.0001, 120, 150, 170, 185]) {
    for (const [a, e] of [
      [0, 0],
      [CERTIFIED_RADIAL, 0],
      [CERTIFIED_RADIAL, CERTIFIED_NONRADIAL],
    ] as const) {
      const params = {
        halfFovTan: Math.tan((fov * Math.PI) / 720),
        radius: R,
        radialParameter: a,
        nonradialParameter: e,
        inverseSteps: 48,
      };
      const projector = new CertifiedProjectionFloat64(params);
      for (const p of [
        [0, 0],
        [0.1, 0.2],
        [-0.6, 0.3],
        [0.8, -0.45],
      ] as const) {
        const ray = projector.unproject([R * p[0], R * p[1]])!;
        const analytic = projectionDifferential(ray, params)!;
        const step = Math.min(1e-6, params.halfFovTan * 1e-5);
        for (let k = 0; k < 2; k++) {
          const tangent = analytic.tangent[k]!;
          const offset = (sign: number) =>
            ray.map(
              (v, i) => v * Math.cos(step) + sign * tangent[i]! * Math.sin(step),
            ) as unknown as Vec3;
          const plus = projector.project(offset(1))!,
            minus = projector.project(offset(-1))!;
          relative(
            analytic.jacobian[k]! / analytic.sigmaMax,
            (plus[0] - minus[0]) / (2 * step * analytic.sigmaMax),
            2e-7,
          );
          relative(
            analytic.jacobian[k + 2]! / analytic.sigmaMax,
            (plus[1] - minus[1]) / (2 * step * analytic.sigmaMax),
            2e-7,
          );
        }
        assert.ok(analytic.determinant > 0);
        relative(analytic.area, analytic.sigmaMin * analytic.sigmaMax);
        if (a === 0 && e === 0) {
          relative(analytic.anisotropy, 1);
          relative(analytic.sigmaMin, R / (params.halfFovTan * (1 + ray[2])));
        }
      }
    }
  }
});

test('relative maps in normalized stereo-screen coordinates are FOV-invariant for fixed coefficients', () => {
  const aspect = 1.5,
    R = 400 * Math.hypot(aspect, 1);
  for (const p of [
    [0, 0],
    [0.2, 0.1],
    [0.8, -0.3],
  ] as const) {
    let reference: number[] | undefined;
    for (const fov of [120, 150, 170]) {
      const common = { radius: R, inverseSteps: 48 };
      const base = {
        ...common,
        halfFovTan:
          (angularPlaneScale((fov * Math.PI) / 180, 'stereographic', aspect) *
            Math.hypot(aspect, 1)) /
          2,
        radialParameter: 0,
        nonradialParameter: 0,
      };
      const synthesized = {
        ...common,
        halfFovTan:
          (angularPlaneScale((fov * Math.PI) / 180, 'certified', aspect) * Math.hypot(aspect, 1)) /
          2,
        radialParameter: CERTIFIED_RADIAL,
        nonradialParameter: CERTIFIED_NONRADIAL,
      };
      const ray = new CertifiedProjectionFloat64(base).unproject([
        p[0] * aspect * 400,
        p[1] * 400,
      ])!;
      const s = projectionDifferential(ray, base)!,
        c = projectionDifferential(ray, synthesized)!;
      const values = [
        c.sigmaMin / s.sigmaMin,
        c.sigmaMax / s.sigmaMax,
        c.anisotropy,
        c.area / s.area,
      ];
      if (reference) values.forEach((v, i) => relative(v, reference![i]!));
      else reference = values;
    }
  }
});
