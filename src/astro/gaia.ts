// Gaia DR4 conventions: how its astrometry and photometry become Stellune's star records (tools/build-sky.mts).
import { DEG, type Vec3 } from './vec.ts';

export const MAS = DEG / 3600000;

export function icrs(ra: number, dec: number): Vec3 {
  const c = Math.cos(dec);
  return [c * Math.cos(ra), c * Math.sin(ra), Math.sin(dec)];
}

/** Years from J2000 to the epoch of Gaia DR4, J2017.5. */
export const EPOCH_YEARS = 17.5;

/**
 * Gaia DR4 astrometry at J2017.5 as the first seven numbers of a star's record from `at` on: its direction at the J2000 origin
 * used by starDirection and the GPU, its motion and its parallax. pmra already contains the cos(dec) factor.
 */
export function astrometryInto(
  out: { [at: number]: number },
  at: number,
  ra: number,
  dec: number,
  east: number,
  north: number,
  plx: number,
) {
  const a = ra * DEG,
    d = dec * DEG,
    sa = Math.sin(a),
    ca = Math.cos(a),
    sd = Math.sin(d),
    cd = Math.cos(d);
  const x = east * MAS,
    y = north * MAS;
  const mx = -sa * x - sd * ca * y;
  const my = ca * x - sd * sa * y;
  const mz = cd * y;
  const px = cd * ca - EPOCH_YEARS * mx,
    py = cd * sa - EPOCH_YEARS * my,
    pz = sd - EPOCH_YEARS * mz,
    scale = 1 / Math.hypot(px, py, pz);
  out[at] = px * scale;
  out[at + 1] = py * scale;
  out[at + 2] = pz * scale;
  out[at + 3] = mx;
  out[at + 4] = my;
  out[at + 5] = mz;
  out[at + 6] = Math.max(0, plx) * MAS;
}
export function astrometry(ra: number, dec: number, east: number, north: number, plx: number) {
  const r = [0, 0, 0, 0, 0, 0, 0] as [number, number, number, number, number, number, number];
  astrometryInto(r, 0, ra, dec, east, north, plx);
  return { p: r.slice(0, 3) as Vec3, mx: r[3], my: r[4], mz: r[5], parallax: r[6] };
}

/** Ballesteros (2012): the temperature whose black body has this B − V, clamped to [−0.4, 2.5]. A colour, not a measured star. */
export function colourTemperature(bv: number) {
  const b = Math.min(2.5, Math.max(-0.4, bv));
  return 4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62));
}

// V − G and B − V at BP − RP = −0.45, −0.35 …: the medians of 886,667 stars of DR4 whose spectra give all of them
// (synthetic_photometry_gspc; V − G scatters by 0.014 mag). B − V below 0.45 is that of the stars of HYG. Past 2.8 V − G is
// Riello et al. (2021) with the offset found there, and B − V goes on by its last slope to 2.5.
const FIRST = -0.45,
  STEP = 0.1;
const beyond = (c: number) => 0.02704 - c * (0.01424 - c * (0.2156 - c * 0.01426)) - 0.035;
// prettier-ignore
const V_LESS_G = [
  0.023, 0.0188, 0.0158, 0.0144, 0.0137, 0.013, 0.0153, 0.0245, 0.0377, 0.0558, 0.0791, 0.1078, 0.1331, 0.1573, 0.1853, 0.2183, 0.2565,
  0.2974, 0.3411, 0.3888, 0.4409, 0.4965, 0.5558, 0.6173, 0.6824, 0.7495, 0.8187, 0.8908, 0.9663, 1.0437, 1.1234, 1.2038, 1.2865,
  ...Array.from({ length: 23 }, (_, i) => beyond(2.85 + i * STEP)),
];
// prettier-ignore
const B_LESS_V = [
  -0.22, -0.18, -0.13, -0.08, -0.03, 0.03, 0.1, 0.178, 0.262, 0.3477, 0.3904, 0.4696, 0.5499, 0.6338, 0.7208, 0.808, 0.899,
  0.9941, 1.0853, 1.175, 1.2661, 1.3498, 1.4325, 1.5193, 1.6027, 1.6849, 1.765, 1.8448, 1.928, 2.0063, 2.0786, 2.1515, 2.2156,
  ...Array.from({ length: 23 }, (_, i) => Math.min(2.5, 2.2886 + 0.07 * i)),
];
/** BP − RP of a source that has none: the median of those brighter than G 11.5. */
const USUAL = 0.9;

/** Johnson V and the colour temperature of a source from its G and BP − RP. */
export function visual(g: number, colour: number) {
  const x = Math.min(V_LESS_G.length - 1.001, Math.max(0, ((Number.isFinite(colour) ? colour : USUAL) - FIRST) / STEP)),
    i = Math.floor(x);
  const at = (table: readonly number[]) => table[i]! + (table[i + 1]! - table[i]!) * (x - i);
  return { v: g + at(V_LESS_G), temperature: colourTemperature(at(B_LESS_V)) };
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
