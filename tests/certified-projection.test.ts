import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CertifiedProjectionFloat64,
  CERTIFIED_RADIAL,
  CERTIFIED_NONRADIAL,
  warpDisk,
  warpDeterminant,
} from '../src/projection/certificates/certified.ts';
import { angularPlaneScale, axisFov, centralPixelsPerRadian } from '../src/projection/models.ts';
import {
  DEFAULT_CAMERA,
  DEG,
  screenToCameraRay,
  skyToScreen,
  screenToSky,
  fovXY,
  angularSeparation,
} from '../src/projection/observerCamera.ts';
import { objectFov } from '../src/projection/framing.ts';

const params = {
  halfFovTan: 3 / 5,
  radius: 1,
  radialParameter: CERTIFIED_RADIAL,
  nonradialParameter: CERTIFIED_NONRADIAL,
  inverseSteps: 28,
};

test('circular v0.1 reference preserves its boundary and the example inverse-error bound', () => {
  const projector = new CertifiedProjectionFloat64(params);
  const reference = new CertifiedProjectionFloat64({ ...params, inverseSteps: 52 });
  for (let i = 0; i < 360; i++) {
    const angle = i * DEG;
    const edge = [Math.cos(angle), Math.sin(angle)] as const;
    const t = params.halfFovTan;
    const direction = [
      (2 * t * edge[0]) / (1 + t * t),
      (2 * t * edge[1]) / (1 + t * t),
      (1 - t * t) / (1 + t * t),
    ] as const;
    const projected = projector.project(direction)!;
    assert.ok(Math.hypot(projected[0] - edge[0], projected[1] - edge[1]) < 1e-12);
    for (const radius of [0, 0.01, 0.5, 0.99]) {
      const p = [radius * edge[0], radius * edge[1]] as const;
      const ray = projector.unproject(p)!;
      assert.ok(angularSeparation(ray, reference.unproject(p)!) < 11 / 1342177280 + 1e-14);
      const restored = projector.unproject(projector.project(ray)!)!;
      assert.ok(angularSeparation(ray, restored) < 11 / 1342177280 + 1e-14);
    }
  }
  assert.deepEqual(projector.unproject([0, 0]), [0, 0, 1]);
  assert.equal(projector.unproject([1.01, 0]), null);
  assert.equal(projector.unproject([NaN, 0]), null);
  assert.equal(projector.project([0, 0, -1]), null);
  assert.equal(projector.project([0, 0, 2]), null);
  for (const invalid of [
    { radialParameter: 0.5 },
    { nonradialParameter: 0.1 },
    { inverseSteps: 0 },
    { radius: Infinity },
    { halfFovTan: 0 },
  ])
    assert.throws(() => new CertifiedProjectionFloat64({ ...params, ...invalid }), RangeError);
  const mutable = { ...params };
  const fixed = new CertifiedProjectionFloat64(mutable);
  mutable.radialParameter = 0.9;
  assert.equal(fixed.params.radialParameter, params.radialParameter);
});

test('certified rectangular viewport retains actual short-axis FOV and covers corners', () => {
  for (const viewport of [
    { width: 1200, height: 800 },
    { width: 390, height: 844 },
    { width: 800, height: 800 },
    { width: 4000, height: 100 },
  ]) {
    for (const fov of [0.0001, 60, 123.855, 185]) {
      const camera = { ...DEFAULT_CAMERA, projection: 'certified' as const, fovRad: fov * DEG };
      const center = { x: viewport.width / 2, y: viewport.height / 2 };
      const top = screenToCameraRay(camera, viewport, { x: center.x, y: 0 });
      const right = screenToCameraRay(camera, viewport, { x: viewport.width, y: center.y });
      const axes = fovXY(camera, viewport);
      assert.ok(Math.abs(2 * Math.atan2(Math.hypot(top[0], top[1]), top[2]) - axes.y) < 1e-10);
      assert.ok(
        Math.abs(2 * Math.atan2(Math.hypot(right[0], right[1]), right[2]) - axes.x) < 1e-10,
      );
      assert.equal(viewport.width >= viewport.height ? axes.y : axes.x, camera.fovRad);
      for (const p of [{ x: 0, y: 0 }, { x: viewport.width, y: viewport.height }, center]) {
        const ray = screenToSky(camera, viewport, p);
        const screen = skyToScreen(camera, viewport, ray)!;
        assert.ok(Math.hypot(screen.x - p.x, screen.y - p.y) < 1e-5);
      }
    }
  }
});

test('certified screen solid angle includes the warp Jacobian, with calibrated central optics', () => {
  const viewport = { width: 1200, height: 800 },
    aspect = viewport.width / viewport.height;
  const camera = { ...DEFAULT_CAMERA, projection: 'certified' as const, fovRad: 123 * DEG };
  const scale = angularPlaneScale(camera.fovRad, 'certified', aspect);
  const radius = scale * Math.hypot(aspect, 1);
  for (const p of [
    { x: 600, y: 400 },
    { x: 45, y: 100 },
    { x: 950, y: 710 },
  ]) {
    const ray = screenToCameraRay(camera, viewport, p),
      epsilon = 0.01;
    const dx = screenToCameraRay(camera, viewport, { x: p.x + epsilon, y: p.y }).map(
      (v, i) => (v - ray[i]!) / epsilon,
    );
    const dy = screenToCameraRay(camera, viewport, { x: p.x, y: p.y + epsilon }).map(
      (v, i) => (v - ray[i]!) / epsilon,
    );
    const numeric = Math.hypot(
      dx[1]! * dy[2]! - dx[2]! * dy[1]!,
      dx[2]! * dy[0]! - dx[0]! * dy[2]!,
      dx[0]! * dy[1]! - dx[1]! * dy[0]!,
    );
    const determinant = warpDeterminant(
      (2 * ray[0]) / ((1 + ray[2]) * radius),
      (2 * ray[1]) / ((1 + ray[2]) * radius),
    );
    const expected = (((2 * scale) / viewport.height) ** 2 * ((1 + ray[2]) / 2) ** 2) / determinant;
    assert.ok(Math.abs(numeric / expected - 1) < 5e-5);
    assert.ok(determinant > 0);
  }
  const central = centralPixelsPerRadian(camera.fovRad, viewport.height, 'certified', aspect);
  assert.ok(Math.abs(central - (viewport.height / (2 * scale)) * 1.125) < 1e-12);
  assert.notDeepEqual(warpDisk(0.3, 0.4), warpDisk(0.3, 0.4, CERTIFIED_RADIAL, 0));
});

test('object framing contains the entire warped angular aperture in either orientation', () => {
  for (const aspect of [0.46, 1, 1.6, 4]) {
    const angularRadius = 0.01;
    const fovY = objectFov(angularRadius, aspect, 'certified') * DEG;
    const viewport = { width: 800 * aspect, height: 800 };
    const camera = {
      ...DEFAULT_CAMERA,
      azimuthRad: 0,
      altitudeRad: 0,
      rollRad: 0,
      projection: 'certified' as const,
      fovRad: aspect >= 1 ? fovY : axisFov(fovY, 1, aspect, 'certified'),
    };
    for (let i = 0; i < 360; i++) {
      const ray = [
        Math.sin(angularRadius) * Math.cos(i * DEG),
        Math.cos(angularRadius),
        Math.sin(angularRadius) * Math.sin(i * DEG),
      ] as const;
      const p = skyToScreen(camera, viewport, ray)!;
      assert.ok(p.insideViewport);
      assert.ok(
        Math.abs(p.x - viewport.width / 2) <= 0.23 * Math.min(viewport.width, viewport.height),
      );
      assert.ok(
        Math.abs(p.y - viewport.height / 2) <= 0.23 * Math.min(viewport.width, viewport.height),
      );
    }
  }
});
