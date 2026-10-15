import test from 'node:test';
import assert from 'node:assert/strict';
import { angularPlaneScale } from '../src/projection/models.ts';
import { DEFAULT_CAMERA, DEG, screenToCameraRay } from '../src/projection/observerCamera.ts';
import { psfFwhmPixels } from '../src/rendering/optics/sampling.ts';
import { OPTICAL_PROFILES } from '../src/science/optics/psf.ts';

test('projection pixel solid angle agrees with a numerical inverse-ray Jacobian', () => {
  for (const projection of ['perspective', 'stereographic'] as const) {
    const camera = {
      ...DEFAULT_CAMERA,
      projection,
      fovRad: (projection === 'perspective' ? 100 : 185) * DEG,
    };
    const viewport = { width: 1200, height: 800 };
    const scale = angularPlaneScale(camera.fovRad, projection);
    for (const pixel of [
      { x: 600, y: 400 },
      { x: 80, y: 100 },
      { x: 1100, y: 760 },
    ]) {
      const ray = screenToCameraRay(camera, viewport, pixel),
        epsilon = 0.001;
      const x = screenToCameraRay(camera, viewport, { x: pixel.x + epsilon, y: pixel.y });
      const y = screenToCameraRay(camera, viewport, { x: pixel.x, y: pixel.y + epsilon });
      const dx = x.map((v, i) => (v - ray[i]!) / epsilon),
        dy = y.map((v, i) => (v - ray[i]!) / epsilon);
      const numeric = Math.hypot(
        dx[1]! * dy[2]! - dx[2]! * dy[1]!,
        dx[2]! * dy[0]! - dx[0]! * dy[2]!,
        dx[0]! * dy[1]! - dx[1]! * dy[0]!,
      );
      const expected =
        ((2 * scale) / viewport.height) ** 2 *
        (projection === 'perspective' ? ray[2] ** 3 : ((1 + ray[2]) / 2) ** 2);
      assert.ok(Math.abs(numeric / expected - 1) < 1e-5);
    }
  }
  assert.ok(psfFwhmPixels(OPTICAL_PROFILES.eye, 185, 800, 0.85, 'stereographic') > 0);
  assert.throws(() => angularPlaneScale(Math.PI, 'perspective'), RangeError);
});
