import { DEG, unit, type Vec3 } from './vec.ts';

export const MAS = DEG / 3600000;
export const STRIDE = 32;
export const SIDE = 16;
export const CAPACITY = 65536;
export const PAGE = 4096;

export function cellId(u: Vec3) {
  const cell = (x: number) => Math.max(0, Math.min(SIDE - 1, Math.floor(((x + 1) * SIDE) / 2)));
  return cell(u[0]) + SIDE * (cell(u[1]) + SIDE * cell(u[2]));
}

export function icrs(ra: number, dec: number): Vec3 {
  const c = Math.cos(dec);
  return [c * Math.cos(ra), c * Math.sin(ra), Math.sin(dec)];
}

// Gaia DR4 astrometry at J2017.5. Propagate to the J2000 origin used by
// starDirection and the GPU. pmra already contains the cos(dec) factor.
export function astrometry(ra: number, dec: number, east: number, north: number, plx: number) {
  const a = ra * DEG,
    d = dec * DEG,
    u = icrs(a, d);
  const x = east * MAS,
    y = north * MAS;
  const mx = -Math.sin(a) * x - Math.sin(d) * Math.cos(a) * y;
  const my = Math.cos(a) * x - Math.sin(d) * Math.sin(a) * y;
  const mz = Math.cos(d) * y;
  const p = unit([u[0] - 17.5 * mx, u[1] - 17.5 * my, u[2] - 17.5 * mz]);
  return { p, mx, my, mz, parallax: Math.max(0, plx) * MAS };
}

// Approximate Johnson V using the EDR3 colour transformation (table 5.7).
// Temperature is a colour proxy, not a measured stellar parameter.
export function visual(g: number, colour: number) {
  const c = Math.min(2.8, Math.max(-0.4, Number.isFinite(colour) ? colour : 0.82));
  const v = g + 0.02704 - c * (0.01424 - c * (0.2156 - c * 0.01426));
  const b = 0.76 * c;
  return { v, temperature: 4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62)) };
}

export function decode(data: DataView, i: number) {
  const o = i * STRIDE;
  const ra = data.getUint32(o, true) / 1e7,
    dec = data.getInt32(o + 4, true) / 1e7;
  const east = data.getInt16(o + 8, true) / 5,
    north = data.getInt16(o + 10, true) / 5;
  const plx = data.getFloat32(o + 12, true),
    g = data.getUint16(o + 16, true) / 1000;
  const colour = data.getInt16(o + 18, true),
    velocity = data.getInt16(o + 20, true);
  return {
    ra,
    dec,
    east,
    north,
    plx,
    g,
    colour: colour === -32768 ? NaN : colour / 1000,
    velocity: velocity === -32768 ? NaN : velocity / 10,
  };
}

export function unpack(data: DataView) {
  const count = data.byteLength / STRIDE;
  const records = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) {
    const { ra, dec, east, north, plx, g, colour } = decode(data, i);
    const { p, mx, my, mz, parallax } = astrometry(ra, dec, east, north, plx);
    const { v, temperature } = visual(g, colour);
    records.set([p[0], p[1], p[2], mx, my, mz, parallax, v, temperature], i * 9);
  }
  return records;
}
