import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CAMERA,
  DEG,
  angularSeparation,
  basis,
  fovXY,
  screenToCameraRay,
  screenToSky,
  skyToScreen,
  viewportViewer,
  type CameraState,
  type V3,
  type Viewport,
} from '../src/projection/observerCamera.ts';
import { axisFov, centralPixelsPerRadian } from '../src/projection/models.ts';
import { objectFov } from '../src/projection/framing.ts';
import { eyeRay, perceivedScales } from '../src/projection/distortion/perceived.ts';
import {
  naturalLocal,
  naturalToStereo,
  stereoToNatural,
  viewerDistance,
} from '../src/projection/natural.ts';

const viewports: Viewport[] = [
  { width: 1200, height: 800 },
  { width: 390, height: 844 },
  { width: 1920, height: 1080, viewingDistancePx: 1800 },
  { width: 4000, height: 100 },
];
const camera = (fovDeg: number): CameraState => ({
  ...DEFAULT_CAMERA,
  projection: 'natural',
  fovRad: fovDeg * DEG,
});

/** World direction at angle h from the optical axis, toward the camera's right. */
function offAxis(c: CameraState, h: number): V3 {
  const { forward, right } = basis(c);
  return [0, 1, 2].map((i) => forward[i]! * Math.cos(h) + right[i]! * Math.sin(h)) as unknown as V3;
}

function perceivedSingularValues(c: CameraState, viewport: Viewport, p: { x: number; y: number }) {
  return perceivedScales(c, viewport, p).perceived;
}

test('at the screen visual angle the natural projection is the real window: rectilinear perspective', () => {
  for (const viewport of viewports) {
    const viewer = viewportViewer(viewport);
    // Short-axis FOV equal to the angle the screen itself subtends at the eye.
    const fov = 2 * Math.atan(Math.min(1, viewport.width / viewport.height) / viewer);
    const natural = { ...camera(0), fovRad: fov };
    const perspective = { ...natural, projection: 'perspective' as const };
    for (const p of [
      { x: 0, y: 0 },
      { x: viewport.width * 0.3, y: viewport.height * 0.8 },
      { x: viewport.width, y: viewport.height / 2 },
    ]) {
      assert.ok(
        angularSeparation(
          screenToCameraRay(natural, viewport, p),
          screenToCameraRay(perspective, viewport, p),
        ) < 1e-12,
      );
      // And it reproduces the viewer's own eye ray exactly.
      assert.ok(
        angularSeparation(screenToCameraRay(natural, viewport, p), eyeRay(viewport, p)) < 1e-12,
      );
    }
  }
});

test('natural projection is perceptually conformal at every zoom; stereographic is not', () => {
  const viewport = viewports[0]!;
  for (const fov of [5, 30, 60, 120, 185]) {
    let worst = 1;
    for (const p of [
      { x: 600, y: 400 },
      { x: 30, y: 30 },
      { x: 1170, y: 780 },
      { x: 900, y: 120 },
    ]) {
      const [lo, hi] = perceivedSingularValues(camera(fov), viewport, p);
      worst = Math.max(worst, hi / lo);
    }
    assert.ok(worst < 1 + 1e-5, `fov ${fov}: perceived K ${worst}`);
  }
  // The stereographic screen is conformal, but the eye sees its corners obliquely.
  const stereo = { ...camera(120), projection: 'stereographic' as const };
  const [lo, hi] = perceivedSingularValues(stereo, viewport, { x: 1, y: 1 });
  assert.ok(hi / lo > 1.01);
});

test('natural FOV calibration, round trip and closed-form plane inverse', () => {
  for (const viewport of viewports) {
    for (const fov of [0.0001, 10, 60, 123.855, 185]) {
      const c = camera(fov);
      const center = { x: viewport.width / 2, y: viewport.height / 2 };
      const top = screenToCameraRay(c, viewport, { x: center.x, y: 0 });
      const right = screenToCameraRay(c, viewport, { x: viewport.width, y: center.y });
      const axes = fovXY(c, viewport);
      const angle = (r: V3) => 2 * Math.atan2(Math.hypot(r[0], r[1]), r[2]);
      assert.ok(Math.abs(angle(top) - axes.y) < 1e-9 * Math.max(1, axes.y));
      assert.ok(Math.abs(angle(right) - axes.x) < 1e-9 * Math.max(1, axes.x));
      assert.equal(viewport.width >= viewport.height ? axes.y : axes.x, c.fovRad);
      for (const p of [{ x: 0, y: 0 }, { x: viewport.width, y: viewport.height }, center]) {
        const screen = skyToScreen(c, viewport, screenToSky(c, viewport, p))!;
        assert.ok(Math.hypot(screen.x - p.x, screen.y - p.y) < 1e-5);
      }
    }
  }
  for (const zoom of [1e-3, 0.2, 1, 7]) {
    for (const p of [
      [0.3, -0.2],
      [5, 9],
      [0, 0],
    ] as const) {
      const s = naturalToStereo(p[0], p[1], zoom);
      const back = stereoToNatural(s[0], s[1], zoom)!;
      assert.ok(Math.hypot(back[0] - p[0], back[1] - p[1]) < 1e-9 * Math.max(1, Math.hypot(...p)));
    }
  }
  // Directions at or beyond the eye's 90-degree cone are not representable on the screen.
  assert.equal(stereoToNatural(2, 0, 1), null);
  assert.throws(() => viewerDistance(0), RangeError);
});

test('natural axis conversion, central scale and object framing agree with the camera', () => {
  const viewport = viewports[0]!,
    aspect = viewport.width / viewport.height,
    viewer = viewportViewer(viewport);
  const c = camera(90);
  const x = axisFov(c.fovRad, 1, aspect, 'natural', viewer);
  assert.ok(Math.abs(axisFov(x, aspect, 1, 'natural', viewer) - c.fovRad) < 1e-12);
  // Pixels per radian at the center by finite differences of the forward map.
  const h = 1e-6,
    p = skyToScreen(c, viewport, offAxis(c, h))!;
  const numeric = (p.x - viewport.width / 2) / h;
  const analytic = centralPixelsPerRadian(c.fovRad, viewport.height, 'natural', aspect, viewer);
  assert.ok(Math.abs(numeric / analytic - 1) < 1e-6);
  for (const v of [viewport, viewports[1]!]) {
    const a = v.width / v.height,
      radius = 0.02;
    const fovY = objectFov(radius, a, 'natural', viewportViewer(v)) * DEG;
    const framed = {
      ...camera(0),
      fovRad: a >= 1 ? fovY : axisFov(fovY, 1, a, 'natural', viewportViewer(v)),
    };
    const edge = skyToScreen(framed, v, offAxis(framed, radius))!;
    assert.ok(Math.abs(edge.x - v.width / 2 - 0.45 * 0.5 * Math.min(v.width, v.height)) < 1e-6);
  }
  // Perceived magnification at the center is the zoom k, and cos(phi) = 1 there.
  const local = naturalLocal(1, 0.25);
  assert.equal(local.magnification, 0.25);
  assert.equal(local.cosPhi, 1);
});
