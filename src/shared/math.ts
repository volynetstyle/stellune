/** Scalar math shared by camera, physical models and UI. No renderer dependencies. */

const PI = Math.PI;
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export const TAU = 2 * Math.PI;

export function clamp(value: number, min = 0, max = 1): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Shortest signed angular difference in [-π, π]. */
export function angleDifference(a: number, b: number): number {
  let delta = a - b;

  // Common case: no wrapping required.
  if (delta >= -Math.PI && delta <= Math.PI) {
    return delta;
  }

  // Preserve accurate range reduction for huge angles.
  if (delta > 1e6 || delta < -1e6) {
    return Math.atan2(Math.sin(delta), Math.cos(delta));
  }

  delta %= TAU;

  if (delta > Math.PI) return delta - TAU;
  if (delta < -Math.PI) return delta + TAU;
  return delta;
}

// If the camera azimuths are already normalized to the range [0, 2π), their difference is guaranteed to lie within (-2π, 2π).
export function angleDifferenceNormalized(a: number, b: number): number {
  const d = a - b;

  if (d > Math.PI) return d - TAU;
  if (d < -Math.PI) return d + TAU;

  return d;
}

export function lerpAngle(a: number, b: number, t: number): number {
  return a + angleDifference(b, a) * t;
}

/** Normalize angle into [0, 2π). */
export function normalizeAnglePositive(value: number): number {
  value %= TAU;
  return value < 0 ? value + TAU : value;
}

// A. Universal remainder-based reduction
function wrapMod(x: number): number {
  x %= TAU;
  if (x > PI) x -= TAU;
  else if (x < -PI) x += TAU;
  return x;
}

// B. Fast path for common small angles
function wrapFast(x: number): number {
  if (x >= -PI && x <= PI) return x;
  return wrapMod(x);
}

// C. Arithmetic reduction, [-π, π)
function wrapFloor(x: number): number {
  return x - TAU * Math.floor((x + PI) / TAU);
}

// D. Only when x is guaranteed inside (-2π, 2π)
function wrapBounded(x: number): number {
  if (x > PI) return x - TAU;
  if (x < -PI) return x + TAU;
  return x;
}
