import type { Vec3 } from '../observation/units.ts';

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
export const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (v: Vec3, s: number): Vec3 => ({ x: v.x * s, y: v.y * s, z: v.z * s });
export const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
export const length = (v: Vec3) => Math.hypot(v.x, v.y, v.z);
export const cross = (a: Vec3, b: Vec3): Vec3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export function normalize(v: Vec3): Vec3 {
  const l = length(v);
  if (!Number.isFinite(l) || l === 0) throw new RangeError('Expected a finite nonzero vector.');
  return scale(v, 1 / l);
}
export const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
export function transform(m: Matrix3, v: Vec3): Vec3 {
  return {
    x: m[0] * v.x + m[1] * v.y + m[2] * v.z,
    y: m[3] * v.x + m[4] * v.y + m[5] * v.z,
    z: m[6] * v.x + m[7] * v.y + m[8] * v.z,
  };
}
export function transpose(m: Matrix3): Matrix3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}
export function bodyRotation(ra: number, dec: number, meridian: number): Matrix3 {
  const a = (ra * Math.PI) / 180,
    d = (dec * Math.PI) / 180,
    w = (meridian * Math.PI) / 180;
  const x = { x: -Math.sin(a), y: Math.cos(a), z: 0 };
  const z = { x: Math.cos(a) * Math.cos(d), y: Math.sin(a) * Math.cos(d), z: Math.sin(d) };
  const y = cross(z, x),
    bx = add(scale(x, Math.cos(w)), scale(y, Math.sin(w))),
    by = add(scale(x, -Math.sin(w)), scale(y, Math.cos(w)));
  return [bx.x, bx.y, bx.z, by.x, by.y, by.z, z.x, z.y, z.z];
}
