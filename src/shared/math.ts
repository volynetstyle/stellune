/** Scalar math shared by the camera, physical models and UI. No renderer dependencies. */
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export const TAU = 2 * Math.PI;

export function clamp(value: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export function angleDifference(a: number, b: number) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}

export function lerpAngle(a: number, b: number, t: number) {
  return a + angleDifference(b, a) * t;
}

export function normalizeAnglePositive(value: number) {
  value %= TAU;
  return value < 0 ? value + TAU : value;
}
