import { add, cross, scale, type Matrix3 } from '../../core/math/vector.ts';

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
