/** Tuple vectors used by angular camera geometry. */
export type V3 = readonly [number, number, number];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const addScaled = (a: V3, b: V3, k: number): V3 => [
  a[0] + k * b[0],
  a[1] + k * b[1],
  a[2] + k * b[2],
];
export const scale = (a: V3, k: number): V3 => [k * a[0], k * a[1], k * a[2]];

export function unit(v: V3): V3 {
  const len = Math.hypot(...v);
  if (!(Number.isFinite(len) && len > 1e-12))
    throw new RangeError('Cannot normalize invalid vector');
  return scale(v, 1 / len);
}

export function angularSeparation(a: V3, b: V3): number {
  // atan2 remains stable near coincident and antipodal directions.
  const u = unit(a),
    v = unit(b);
  const cx = u[1] * v[2] - u[2] * v[1];
  const cy = u[2] * v[0] - u[0] * v[2];
  const cz = u[0] * v[1] - u[1] * v[0];
  return Math.atan2(Math.hypot(cx, cy, cz), dot(u, v));
}
