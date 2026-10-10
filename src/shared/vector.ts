/** Plain float64 vectors, independent of coordinate frames. */
export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface MutableVec3 {
  x: number;
  y: number;
  z: number;
}

/** Row-major 3×3 matrix. */
export type Matrix3 = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export const IDENTITY: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

// ── Pure API ──────────────────────────────────────────

export const add = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.x + b.x,
  y: a.y + b.y,
  z: a.z + b.z,
});

export const sub = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.x - b.x,
  y: a.y - b.y,
  z: a.z - b.z,
});

export const scale = (v: Vec3, s: number): Vec3 => ({
  x: v.x * s,
  y: v.y * s,
  z: v.z * s,
});

export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;

export const lengthSquared = (v: Vec3): number => v.x * v.x + v.y * v.y + v.z * v.z;

export const length = (v: Vec3): number => Math.hypot(v.x, v.y, v.z);

export const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

export function normalize(v: Vec3): Vec3 {
  const x = v.x,
    y = v.y,
    z = v.z;
  const len = Math.hypot(x, y, z);

  if (len === 0 || !Number.isFinite(len)) throw new RangeError('Expected a finite nonzero vector.');

  return { x: x / len, y: y / len, z: z / len };
}

export const transform = (m: Matrix3, v: Vec3): Vec3 => {
  const { x, y, z } = v;

  return {
    x: m[0] * x + m[1] * y + m[2] * z,
    y: m[3] * x + m[4] * y + m[5] * z,
    z: m[6] * x + m[7] * y + m[8] * z,
  };
};

export const transpose = (m: Matrix3): Matrix3 => [
  m[0],
  m[3],
  m[6],
  m[1],
  m[4],
  m[7],
  m[2],
  m[5],
  m[8],
];

// ── Zero-allocation API ───────────────────────────────

export function addInto(out: MutableVec3, a: Vec3, b: Vec3): MutableVec3 {
  out.x = a.x + b.x;
  out.y = a.y + b.y;
  out.z = a.z + b.z;
  return out;
}

export function subInto(out: MutableVec3, a: Vec3, b: Vec3): MutableVec3 {
  out.x = a.x - b.x;
  out.y = a.y - b.y;
  out.z = a.z - b.z;
  return out;
}

export function scaleInto(out: MutableVec3, v: Vec3, s: number): MutableVec3 {
  out.x = v.x * s;
  out.y = v.y * s;
  out.z = v.z * s;
  return out;
}

export function crossInto(out: MutableVec3, a: Vec3, b: Vec3): MutableVec3 {
  const ax = a.x,
    ay = a.y,
    az = a.z;
  const bx = b.x,
    by = b.y,
    bz = b.z;

  out.x = ay * bz - az * by;
  out.y = az * bx - ax * bz;
  out.z = ax * by - ay * bx;
  return out;
}

export function normalizeInto(out: MutableVec3, v: Vec3): MutableVec3 {
  const x = v.x,
    y = v.y,
    z = v.z;
  const len = Math.hypot(x, y, z);

  if (len === 0 || !Number.isFinite(len)) throw new RangeError('Expected a finite nonzero vector.');

  out.x = x / len;
  out.y = y / len;
  out.z = z / len;
  return out;
}

export function transformInto(out: MutableVec3, m: Matrix3, v: Vec3): MutableVec3 {
  const x = v.x,
    y = v.y,
    z = v.z;

  out.x = m[0] * x + m[1] * y + m[2] * z;
  out.y = m[3] * x + m[4] * y + m[5] * z;
  out.z = m[6] * x + m[7] * y + m[8] * z;
  return out;
}
