import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  angularSeparation,
  basis,
  DEFAULT_CAMERA,
  DEG,
  fovXY,
  fromAltAz,
  panFrom,
  pointAt,
  pointSkyAtPixel,
  pointSkyAtPixelFree,
  screenToSky,
  skyToScreen,
  toAltAz,
  unit,
  visibleCap,
  zoomAt,
  type CameraState,
} from '../src/projection/observerCamera.ts';

const near = (actual: number, expected: number, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);

test('ENU cardinal directions, orthonormal frame and pointing at a pole', () => {
  for (const [azimuth, expected] of [
    [0, [0, 1, 0]],
    [90, [1, 0, 0]],
    [180, [0, -1, 0]],
    [270, [-1, 0, 0]],
  ] as const) {
    near(angularSeparation(fromAltAz(azimuth * DEG, 0), expected), 0);
    near(toAltAz(expected).azimuthRad, azimuth * DEG);
  }
  const c = { ...DEFAULT_CAMERA, azimuthRad: 2.3, altitudeRad: Math.PI / 2, rollRad: 0.7 };
  const b = basis(c);
  for (const vector of Object.values(b)) near(Math.hypot(...vector), 1);
  near(
    b.right.reduce((sum, v, i) => sum + v * b.up[i]!, 0),
    0,
  );
  assert.equal(pointAt(c, [0, 0, 1]).azimuthRad, c.azimuthRad);
  assert.throws(() => unit([Infinity, 0, 0]), RangeError);
  assert.throws(() => fovXY(c, { width: Infinity, height: 10 }), RangeError);
});

test('free camera anchors remain exact at poles, antipodes, roll and wide stereo views', () => {
  const viewport = { width: 1200, height: 800 };
  for (const projection of ['perspective', 'stereographic', 'certified', 'natural'] as const) {
    for (const altitude of [-90, -89.999, 0, 89.999, 90]) {
      const camera = {
        ...DEFAULT_CAMERA,
        projection,
        altitudeRad: altitude * DEG,
        rollRad: 0.73,
        fovRad: (projection === 'perspective' ? 100 : 185) * DEG,
      };
      for (const pixel of [
        { x: 300, y: 330 },
        { x: 900, y: 100 },
        { x: 600, y: 400 },
      ]) {
        for (const target of [
          [0, 0, 1],
          [0, 0, -1],
          [1, 0, 0],
          screenToSky(camera, viewport, pixel).map((v) => -v),
        ] as const) {
          const anchored = pointSkyAtPixelFree(
            camera,
            viewport,
            target as readonly [number, number, number],
            pixel,
          );
          assert.ok(anchored.exact);
          assert.ok(anchored.residualRad < 1e-9);
          near(
            angularSeparation(
              screenToSky(anchored.camera, viewport, pixel),
              target as readonly [number, number, number],
            ),
            0,
          );
        }
      }
    }
  }
});

test('all angular projections invert with portrait, roll, offsets and extreme FOV', () => {
  let seed = 91823;
  const random = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  for (const projection of ['perspective', 'stereographic', 'certified', 'natural'] as const) {
    for (const viewport of [
      { width: 1500, height: 900 },
      { width: 390, height: 844, centerOffsetXPx: 15, centerOffsetYPx: -25 },
    ]) {
      for (const fov of [0.0001, 10, 100, projection === 'perspective' ? 120 : 185]) {
        for (let i = 0; i < 60; i++) {
          const camera: CameraState = {
            azimuthRad: random() * 2 * Math.PI,
            altitudeRad: (random() - 0.5) * Math.PI,
            rollRad: random() * 2 * Math.PI,
            projection,
            fovRad: fov * DEG,
          };
          const pixel = { x: random() * viewport.width, y: random() * viewport.height };
          const direction = screenToSky(camera, viewport, pixel);
          const screen = skyToScreen(camera, viewport, direction)!;
          near(screen.x, pixel.x, fov < 0.001 ? 1e-6 : 1e-8);
          near(screen.y, pixel.y, fov < 0.001 ? 1e-6 : 1e-8);
          const cap = visibleCap(camera, viewport);
          assert.ok(angularSeparation(cap.centerENU, direction) <= cap.angularRadiusRad + 1e-12);
        }
      }
    }
  }
});

test('perspective projection agrees with Three.js in landscape, portrait and at zenith', () => {
  for (const viewport of [
    { width: 1200, height: 800 },
    { width: 390, height: 844 },
  ]) {
    for (const altitudeRad of [0, 70 * DEG, Math.PI / 2, -Math.PI / 2]) {
      const camera: CameraState = {
        ...DEFAULT_CAMERA,
        projection: 'perspective',
        altitudeRad,
        rollRad: 0.4,
      };
      const frame = basis(camera);
      const three = new THREE.PerspectiveCamera(
        fovXY(camera, viewport).y / DEG,
        viewport.width / viewport.height,
        0.1,
        10,
      );
      three.up.set(frame.up[0], frame.up[2], -frame.up[1]);
      three.lookAt(frame.forward[0], frame.forward[2], -frame.forward[1]);
      three.updateMatrixWorld();
      for (const pixel of [
        { x: 0, y: 0 },
        { x: 100, y: 200 },
        { x: viewport.width / 2, y: viewport.height / 2 },
      ]) {
        const ray = screenToSky(camera, viewport, pixel);
        const projected = new THREE.Vector3(ray[0], ray[2], -ray[1]).project(three);
        near(((projected.x + 1) * viewport.width) / 2, pixel.x);
        near(((1 - projected.y) * viewport.height) / 2, pixel.y);
      }
    }
  }
});

test('drag and zoom preserve reachable anchors and report constrained residuals', () => {
  for (const projection of ['perspective', 'stereographic', 'certified', 'natural'] as const) {
    const viewport = { width: 1000, height: 700 };
    const c = { ...DEFAULT_CAMERA, projection, altitudeRad: 20 * DEG };
    const down = { x: 650, y: 300 },
      now = { x: 500, y: 420 };
    const ray = screenToSky(c, viewport, down);
    const drag = panFrom(c, viewport, down, now);
    assert.ok(drag.exact);
    near(angularSeparation(screenToSky(drag.camera, viewport, now), ray), 0);
    const zoom = zoomAt(c, viewport, down, 1.5);
    assert.ok(zoom.exact);
    near(angularSeparation(screenToSky(zoom.camera, viewport, down), ray), 0);
    const impossible = pointSkyAtPixel(c, viewport, [0, 0, 1], { x: 800, y: 350 });
    assert.equal(impossible.exact, false);
    near(
      impossible.residualRad,
      angularSeparation(screenToSky(impossible.camera, viewport, { x: 800, y: 350 }), [0, 0, 1]),
    );
    assert.ok(impossible.residualRad > 0.01);
  }
  assert.throws(
    () => zoomAt(DEFAULT_CAMERA, { width: 800, height: 600 }, { x: 0, y: 0 }, 0),
    RangeError,
  );
  assert.equal(
    skyToScreen(
      { ...DEFAULT_CAMERA, projection: 'perspective', azimuthRad: 0, altitudeRad: 0 },
      { width: 800, height: 600 },
      [0, -1, 0],
    ),
    null,
  );
});
