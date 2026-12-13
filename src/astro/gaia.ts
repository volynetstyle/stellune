// Gaia DR4 conventions: how its astrometry and photometry become Stellune's star records (tools/build-sky.mts).
import { DEG, unit, type Vec3 } from './vec.ts';

export const MAS = DEG / 3600000;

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

/** What Gaia DR4 measured for one source, as Stellune keeps it. */
export interface GaiaMeasurement {
  readonly id: bigint;
  /** G magnitude. */
  readonly g: number;
  /** BP − RP colour, NaN when absent. */
  readonly colour: number;
  /** Radial velocity, km/s, NaN when absent. */
  readonly velocity: number;
}
