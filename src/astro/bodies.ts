// Physical constants of the observed bodies: radii and rotation (NAIF PCK00011, IAU/WGCCRE), visual photometry
// (Mallama & Hilton 2018, Astronomy and Computing 25, 10) and colour.
import { NAIF } from './ephemeris.ts';
import { DEG, identity, type Mat3 } from './vec.ts';

export type PlanetName = 'mercury' | 'venus' | 'mars' | 'jupiter' | 'saturn' | 'uranus' | 'neptune';

export interface PlanetConstants {
  readonly name: PlanetName;
  readonly naif: number;
  /** Equatorial and polar radii, km (PCK00011). */
  readonly radius: readonly [number, number];
  /** Johnson B−V of the disc-integrated light (Mallama & Hilton 2018, table 1). */
  readonly colourBV: number;
}

export const PLANETS: readonly PlanetConstants[] = [
  {
    name: 'mercury',
    naif: NAIF.mercury,
    radius: [2440.53, 2438.26],
    colourBV: 0.93,
  },
  { name: 'venus', naif: NAIF.venus, radius: [6051.8, 6051.8], colourBV: 0.82 },
  {
    name: 'mars',
    naif: NAIF.marsBary,
    radius: [3396.19, 3376.2],
    colourBV: 1.36,
  },
  {
    name: 'jupiter',
    naif: NAIF.jupiterBary,
    radius: [71492, 66854],
    colourBV: 0.83,
  },
  {
    name: 'saturn',
    naif: NAIF.saturnBary,
    radius: [60268, 54364],
    colourBV: 1.04,
  },
  {
    name: 'uranus',
    naif: NAIF.uranusBary,
    radius: [25559, 24973],
    colourBV: 0.56,
  },
  {
    name: 'neptune',
    naif: NAIF.neptuneBary,
    radius: [24764, 24341],
    colourBV: 0.41,
  },
];

export const SUN_RADIUS_KM = 695700;
export const MOON_RADIUS_KM = 1737.4;
export const EARTH_RADIUS_KM = 6378.1366;

/**
 * Mallama & Hilton (2018) V magnitude as seen from Earth. r, d in AU, phase in degrees,
 * planetocentric sub-observer and subsolar latitudes in radians.
 */
export function planetMagnitude(
  name: PlanetName,
  r: number,
  d: number,
  phase: number,
  subLatitude = 0,
  solarLatitude = subLatitude,
  year = 2000,
): number {
  const a = phase,
    distance = 5 * Math.log10(r * d);
  switch (name) {
    case 'mercury':
      return (
        distance -
        0.613 +
        a * (6.328e-2 + a * (-1.6336e-3 + a * (3.3644e-5 + a * (-3.4265e-7 + a * (1.6893e-9 - a * 3.0334e-12)))))
      );
    case 'venus':
      return (
        distance +
        (a < 163.7
          ? -4.384 + a * (-1.044e-3 + a * (3.687e-4 + a * (-2.814e-6 + a * 8.938e-9)))
          : 236.05828 + a * (-2.81914 + a * 8.39034e-3))
      );
    case 'mars':
      return distance - 1.601 + a * (2.267e-2 - a * 1.302e-4);
    case 'jupiter':
      return (
        distance +
        (a <= 12 ? -9.395 + a * (-3.7e-4 + a * 6.16e-4) : -9.428 - 2.5 * Math.log10(jupiterHighPhase(a / 180)))
      );
    case 'saturn': {
      // Eq. 10: when the Sun illuminates the back of the rings, they add no light.
      const s = Math.sin(Math.sqrt(Math.max(0, subLatitude * solarLatitude)));
      return distance - 8.914 - 1.825 * s + 0.026 * a - 0.378 * s * Math.exp(-2.25 * a);
    }
    case 'uranus': {
      // Eqs. 13–14 use planetographic latitude and omit the unmeasured high-phase correction.
      const graphic = (b: number) => Math.atan(Math.abs(Math.tan(b)) * (25559 / 24973) ** 2);
      const latitude = (graphic(subLatitude) + graphic(solarLatitude)) / (2 * DEG);
      return distance - 7.11 - 8.4e-4 * latitude;
    }
    case 'neptune':
      // Eqs. 16–17: secular brightening from 1980 to 2000, large-phase curve beyond 1.9°.
      return (
        distance -
        6.89 -
        0.11 * Math.min(1, Math.max(0, (year - 1980) / 20)) +
        (year >= 2000 && a > 1.9 ? a * (7.944e-3 + a * 9.617e-5) : 0)
      );
  }
}
function jupiterHighPhase(x: number) {
  return 1 - 1.507 * x - 0.363 * x ** 2 - 0.062 * x ** 3 + 2.809 * x ** 4 - 1.876 * x ** 5;
}

/** ICRF → body-fixed rotation from pole right ascension, declination and prime meridian (radians), into `out`. */
export function bodyFrame(alpha: number, delta: number, w: number, out: Mat3 = identity()): Mat3 {
  // Rz(w) · Rx(b) · Rz(a), with the third row independent of spin.
  const a = Math.PI / 2 + alpha,
    b = Math.PI / 2 - delta;
  const ca = Math.cos(a),
    sa = Math.sin(a),
    cb = Math.cos(b),
    sb = Math.sin(b);
  const c = Math.cos(w),
    s = Math.sin(w);
  const [x, y, z] = out;
  x[0] = c * ca - s * (cb * sa);
  x[1] = c * sa + s * (cb * ca);
  x[2] = s * sb;
  y[0] = -s * ca - c * (cb * sa);
  y[1] = -s * sa + c * (cb * ca);
  y[2] = c * sb;
  z[0] = sb * sa;
  z[1] = -sb * ca;
  z[2] = cb;
  return out;
}

// Earth–Moon nutation–precession angles E1…E13 (PCK00011 BODY3_NUT_PREC_ANGLES): degrees and degrees per century.
const E = [
  [125.045, -1935.5364525],
  [250.089, -3871.072905],
  [260.008, 475263.3328725],
  [176.625, 487269.629985],
  [357.529, 35999.0509575],
  [311.589, 964468.49931],
  [134.963, 477198.869325],
  [276.617, 12006.300765],
  [34.226, 63863.5132425],
  [15.134, -5806.6093575],
  [119.743, 131.84064],
  [239.961, 6003.1503825],
  [25.053, 473327.79642],
] as const;
const MOON_RA = [-3.8787, -0.1204, 0.07, -0.0172, 0, 0.0072, 0, 0, 0, -0.0052, 0, 0, 0.0043];
const MOON_DEC = [1.5419, 0.0239, -0.0278, 0.0068, 0, -0.0029, 0.0009, 0, 0, 0.0008, 0, 0, -0.0009];
const MOON_PM = [
  3.561, 0.1208, -0.0642, 0.0158, 0.0252, -0.0066, -0.0047, -0.0046, 0.0028, 0.0052, 0.004, 0.0019, -0.0044,
];

/** IAU/WGCCRE lunar orientation (ICRF → IAU_MOON body axes). d: TDB days, T: TDB centuries past J2000. */
export function moonFrame(d: number, T: number, out?: Mat3): Mat3 {
  let ra = 269.9949 + 0.0031 * T,
    dec = 66.5392 + 0.013 * T,
    w = 38.3213 + 13.17635815 * d - 1.4e-12 * d * d;
  for (let i = 0; i < 13; i++) {
    const angle = (E[i]![0] + E[i]![1] * T) * DEG;
    ra += MOON_RA[i]! * Math.sin(angle);
    dec += MOON_DEC[i]! * Math.cos(angle);
    w += MOON_PM[i]! * Math.sin(angle);
  }
  return frameOf(out, ra, dec, w);
}

const frameOf = (out: Mat3 | undefined, ra: number, dec: number, w: number) =>
  bodyFrame(ra * DEG, dec * DEG, (w % 360) * DEG, out);

/** Planet orientation, leading PCK00011 terms (small nutation terms of Mars and Jupiter omitted: < 0.01°). */
export function planetFrame(name: PlanetName, d: number, T: number, out?: Mat3): Mat3 {
  switch (name) {
    case 'mercury':
      return frameOf(out, 281.0103 - 0.0328 * T, 61.4155 - 0.0049 * T, 329.5988 + 6.1385108 * d);
    case 'venus':
      return frameOf(out, 272.76, 67.16, 160.2 - 1.4813688 * d);
    case 'mars':
      return frameOf(out, 317.269202 - 0.10927547 * T, 54.432516 - 0.05827105 * T, 176.049863 + 350.891982443297 * d);
    case 'jupiter':
      return frameOf(out, 268.056595 - 0.006499 * T, 64.495303 + 0.002413 * T, 284.95 + 870.536 * d);
    case 'saturn':
      return frameOf(out, 40.589 - 0.036 * T, 83.537 - 0.004 * T, 38.9 + 810.7939024 * d);
    case 'uranus':
      return frameOf(out, 257.311, -15.175, 203.81 - 501.1600928 * d);
    case 'neptune': {
      const n = (357.85 + 52.316 * T) * DEG;
      return frameOf(out, 299.36 + 0.7 * Math.sin(n), 43.46 - 0.51 * Math.cos(n), 249.978 + 541.1397757 * d - 0.48 * Math.sin(n));
    }
  }
}
