// Float64 3-vectors and 3×3 matrices as plain tuples. Matrices are row-major: m[r][c].
export type Vec3 = [number, number, number];
export type Mat3 = [Vec3, Vec3, Vec3];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => scale(a, 1 / norm(a));

/** Angle between two vectors, stable at small and large angles: atan2(|a × b|, a · b), without building a × b. */
export const angle = (a: Vec3, b: Vec3) =>
  Math.atan2(
    Math.hypot(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]),
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  );

export const mul = (m: Mat3, v: Vec3): Vec3 => [dot(m[0], v), dot(m[1], v), dot(m[2], v)];
export const transpose = (m: Mat3): Mat3 => [
  [m[0][0], m[1][0], m[2][0]],
  [m[0][1], m[1][1], m[2][1]],
  [m[0][2], m[1][2], m[2][2]],
];
export function matmul(a: Mat3, b: Mat3): Mat3 {
  return matmulInto(identity(), a, b);
}
/** a · bᵀ directly from rows of the two rotations. */
export function matmulTransposed(a: Mat3, bt: Mat3): Mat3 {
  return matmulTransposedInto(identity(), a, bt);
}
/** The same vector made one long. */
export function unitInPlace(v: Vec3) {
  const s = 1 / norm(v);
  for (let i = 0; i < 3; i++) v[i]! *= s;
}
// In place, for state kept from frame to frame: the same arithmetic, in the same order, as the functions above. `out`
// must not be an argument.
/** m · v. */
export function mulInto(out: Vec3, m: Mat3, v: Vec3): Vec3 {
  out[0] = dot(m[0], v);
  out[1] = dot(m[1], v);
  out[2] = dot(m[2], v);
  return out;
}
/** mᵀ · v (the inverse of a rotation), as mul(transpose(m), v). */
export function mulTransposeInto(out: Vec3, m: Mat3, v: Vec3): Vec3 {
  out[0] = m[0][0] * v[0] + m[1][0] * v[1] + m[2][0] * v[2];
  out[1] = m[0][1] * v[0] + m[1][1] * v[1] + m[2][1] * v[2];
  out[2] = m[0][2] * v[0] + m[1][2] * v[1] + m[2][2] * v[2];
  return out;
}
export function transposeInto(out: Mat3, m: Mat3): Mat3 {
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r]![c] = m[c]![r]!;
  return out;
}
/** a · b, as matmul(a, b). */
export function matmulInto(out: Mat3, a: Mat3, b: Mat3): Mat3 {
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) out[r]![c] = a[r]![0]! * b[0]![c]! + a[r]![1]! * b[1]![c]! + a[r]![2]! * b[2]![c]!;
  return out;
}
/** a · bᵀ, as matmulTransposed(a, bt). */
export function matmulTransposedInto(out: Mat3, a: Mat3, bt: Mat3): Mat3 {
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r]![c] = dot(a[r]!, bt[c]!);
  return out;
}
export const scaleInto = (out: Vec3, v: Vec3, s: number): Vec3 => (
  (out[0] = v[0] * s),
  (out[1] = v[1] * s),
  (out[2] = v[2] * s),
  out
);
export const copyInto = (out: Vec3, v: Vec3): Vec3 => ((out[0] = v[0]), (out[1] = v[1]), (out[2] = v[2]), out);
export const identity = (): Mat3 => [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];

/** Rotation of the coordinate frame about axis 1/2/3 by angle a (passive, as in the IERS conventions). */
export const rotX = (a: number) => rotInto(identity(), 0, a);
export const rotZ = (a: number) => rotInto(identity(), 2, a);
/** The rotation about axis 0, 1 or 2 in place. */
export function rotInto(out: Mat3, axis: 0 | 1 | 2, a: number): Mat3 {
  const c = Math.cos(a),
    s = Math.sin(a),
    i = (axis + 1) % 3,
    j = (axis + 2) % 3;
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) out[r]![k] = r === k ? 1 : 0;
  out[i]![i] = c;
  out[i]![j] = s;
  out[j]![i] = -s;
  out[j]![j] = c;
  return out;
}

export const DEG = Math.PI / 180;
export const ARCSEC = DEG / 3600;
