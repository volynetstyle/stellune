import test from 'node:test';
import assert from 'node:assert/strict';
import { objectFov, MIN_FOV } from '../src/projection/framing.ts';

test('planet framing fits a lunar disc, distant Neptune and Saturn rings in portrait and landscape', () => {
  for (const radius of [0.0045, 0.000005, 0.0001]) {
    for (const aspect of [0.46, 1, 1.6]) {
      const fov = objectFov(radius, aspect);
      const occupied = Math.tan(radius) / Math.tan((fov * Math.PI) / 360);
      assert.ok(Math.abs(occupied / Math.min(1, aspect) - 0.45) < 1e-10);
    }
  }
  assert.ok(objectFov(0.000005, 1) < 0.2);
  assert.ok(objectFov(0.0001 * 2.27, 1) > objectFov(0.0001, 1) * 2);
  assert.equal(objectFov(1e-12, 1), MIN_FOV);
  assert.throws(() => objectFov(NaN, 1), RangeError);
  assert.throws(() => objectFov(0.1, 0), RangeError);
});

test('stereographic framing uses its own angular scale in both viewport orientations', () => {
  for (const aspect of [0.46, 1, 1.6]) {
    for (const radius of [0.0045, 0.000005, 0.3]) {
      const fov = objectFov(radius, aspect, 'stereographic');
      const occupied = Math.tan(radius / 2) / Math.tan((fov * Math.PI) / 720);
      assert.ok(Math.abs(occupied / Math.min(1, aspect) - 0.45) < 1e-10);
    }
  }
});
