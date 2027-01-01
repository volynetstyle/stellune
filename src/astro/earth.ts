// Earth orientation and the observer's place.
//
// GCRS → true equator and equinox of date (IAU 2006 frame bias and precession, IAU 2000B nutation)
// → terrestrial (GAST of UT1) → ITRS (polar motion) → local East/North/Up.
// The horizon frame used everywhere is ENU: x east, y north, z up (geodetic).
//
// Earth orientation parameters (IERS Bulletin A) are inputs: UT1 − UTC up to 0.9 s turns the sky by up to 13.5″,
// polar motion moves the zenith by up to ~0.5″. Without them both are taken as zero.
import { nutation } from './nutation.ts';
import { ttCenturies, type Instant } from './time.ts';
import {
  ARCSEC,
  DEG,
  identity,
  matmul,
  matmulInto,
  mulTransposeInto,
  rotInto,
  rotX,
  rotZ,
  transpose,
  type Mat3,
  type Vec3,
} from './vec.ts';

export const WGS84_A_KM = 6378.137;
export const WGS84_F = 1 / 298.257223563;
export const EARTH_ROTATION_RAD_S = 7.292115146706979e-5;

/** The mean equator and equinox of J2000.0 (EME2000, the axes of spacecraft trajectories) → GCRS: the frame bias, 0.023″ in
 *  all (IERS Conventions 2010, 5.4.4: ξ₀, η₀ and dα₀). Seen from the ground it moves a spacecraft 400 km up by 0.4″. */
export const EME2000_TO_GCRS: Mat3 = transpose(
  matmul(matmul(rotX(0.0068192 * ARCSEC), rotInto(identity(), 1, -0.016617 * ARCSEC)), rotZ(-0.0146 * ARCSEC)),
);

export interface Site {
  /** Geodetic latitude, degrees north. */
  readonly latitude: number;
  /** Longitude, degrees east. */
  readonly longitude: number;
  /** Height above the WGS84 ellipsoid, metres. */
  readonly height: number;
}

/** Earth-fixed (ITRS-like) position of a geodetic site, km. */
export function siteEarthFixed(site: Site): Vec3 {
  const phi = site.latitude * DEG,
    lambda = site.longitude * DEG,
    h = site.height / 1000;
  const e2 = WGS84_F * (2 - WGS84_F);
  const n = WGS84_A_KM / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  return [
    (n + h) * Math.cos(phi) * Math.cos(lambda),
    (n + h) * Math.cos(phi) * Math.sin(lambda),
    (n * (1 - e2) + h) * Math.sin(phi),
  ];
}

/** Rows are the East, North and Up unit vectors in Earth-fixed axes: multiplying maps Earth-fixed → ENU. */
export function enuBasis(site: Site): Mat3 {
  const phi = site.latitude * DEG,
    lambda = site.longitude * DEG;
  const sp = Math.sin(phi),
    cp = Math.cos(phi),
    sl = Math.sin(lambda),
    cl = Math.cos(lambda);
  return [
    [-sl, cl, 0],
    [-sp * cl, -sp * sl, cp],
    [cp * cl, cp * sl, sp],
  ];
}

/** IERS Earth orientation parameters for an instant. */
export interface EarthOrientationParameters {
  /** UT1 − UTC, seconds. */
  readonly dut1?: number;
  /** Pole coordinates, arcseconds. */
  readonly xp?: number;
  readonly yp?: number;
}

export interface EarthOrientation {
  /** Greenwich apparent sidereal time, radians. */
  readonly gast: number;
  /** GCRS → Earth-fixed (ITRS). */
  readonly gcrsToEarth: Mat3;
}

// Private scratch. Nothing returned below refers to it.
const a0 = identity(),
  b0 = identity(),
  c0 = identity(),
  d0 = identity();

export function earthOrientation(t: Instant, eop: EarthOrientationParameters = {}): EarthOrientation {
  // Fukushima–Williams angles (IAU 2006 P03), including the GCRS frame bias.
  const T = ttCenturies(t);
  const { dPsi, dEpsilon, node } = nutation(T);
  const gamma =
    (-0.052928 + T * (10.556378 + T * (0.4932044 + T * (-0.00031238 + T * (-2.788e-6 + 2.6e-8 * T))))) * ARCSEC;
  const phi =
    (84381.412819 + T * (-46.811016 + T * (0.0511268 + T * (0.00053289 + T * (-4.4e-7 - 1.76e-8 * T))))) * ARCSEC;
  const psi =
    (-0.041775 + T * (5038.481484 + T * (1.5584175 + T * (-0.00018522 + T * (-2.6452e-5 - 1.48e-8 * T))))) * ARCSEC;
  const epsilon =
    (84381.406 + T * (-46.836769 + T * (-0.0001831 + T * (0.0020034 + T * (-5.76e-7 - 4.34e-8 * T))))) * ARCSEC;
  const gcrsToTrue = matmul(
    matmulInto(c0, rotInto(a0, 0, -epsilon - dEpsilon), rotInto(b0, 2, -psi - dPsi)),
    matmulInto(d0, rotInto(a0, 0, phi), rotInto(b0, 2, gamma)),
  );
  // Equation of the equinoxes including the two largest complementary terms (IERS 2010, table 5.2e).
  const eqeq = dPsi * Math.cos(epsilon) + ARCSEC * (0.00264096 * Math.sin(node) + 0.00006352 * Math.sin(2 * node));
  const gast = greenwichMeanSiderealTime(t.ut1Days, T) + eqeq;
  // ITRS = W⁻¹ · R3(GAST) · NPB with W = R3(−s′) R2(xp) R1(yp) (IERS Conventions 2010, eq. 5.3; s′ < 0.1 mas).
  const polar = matmulInto(c0, rotInto(a0, 0, -(eop.yp ?? 0) * ARCSEC), rotInto(b0, 1, -(eop.xp ?? 0) * ARCSEC));
  return { gast, gcrsToEarth: matmul(polar, matmulInto(d0, rotInto(a0, 2, gast), gcrsToTrue)) };
}

/** ERA(UT1) + the IAU 2006 polynomial in TT. */
function greenwichMeanSiderealTime(ut1Days: number, T: number) {
  const turns = 0.779057273264 + 0.00273781191135448 * ut1Days + (ut1Days % 1);
  const era = 2 * Math.PI * (turns - Math.floor(turns));
  const polynomial =
    0.014506 + ((((-0.0000000368 * T - 0.000029956) * T - 0.00000044) * T + 1.3915817) * T + 4612.156534) * T;
  return era + polynomial * ARCSEC;
}

export interface ObserverFrame {
  readonly orientation: EarthOrientation;
  /** GCRS → ENU at the site. */
  readonly gcrsToEnu: Mat3;
  /** Geocentric position and velocity of the observer in GCRS, km and km/s. */
  readonly geocentricPosition: Vec3;
  readonly geocentricVelocity: Vec3;
}

export function observerFrame(site: Site, t: Instant, eop: EarthOrientationParameters = {}): ObserverFrame {
  const orientation = earthOrientation(t, eop);
  const fixed = siteEarthFixed(site);
  const { gcrsToEarth } = orientation;
  const geocentricPosition = mulTransposeInto([0, 0, 0], gcrsToEarth, fixed);
  // Rotation about the true pole: v = ω ẑ × r in the terrestrial frame, rotated with the position.
  const w = EARTH_ROTATION_RAD_S;
  const x = fixed[0];
  fixed[0] = -w * fixed[1];
  fixed[1] = w * x;
  fixed[2] = 0;
  const geocentricVelocity = mulTransposeInto([0, 0, 0], gcrsToEarth, fixed);
  return {
    orientation,
    gcrsToEnu: matmul(enuBasis(site), orientation.gcrsToEarth),
    geocentricPosition,
    geocentricVelocity,
  };
}

/** Azimuth (from north toward east) and elevation, radians, of an ENU direction. */
export function horizontal(enu: Vec3): { azimuth: number; elevation: number } {
  const azimuth = Math.atan2(enu[0], enu[1]);
  return {
    azimuth: azimuth < 0 ? azimuth + 2 * Math.PI : azimuth,
    elevation: Math.atan2(enu[2], Math.hypot(enu[0], enu[1])),
  };
}

/** Gaussian radius of curvature of WGS84 in km at a geodetic latitude in degrees. */
export function localEarthRadius(latitudeDeg: number): number {
  const phi = latitudeDeg * DEG,
    a = WGS84_A_KM;
  // Gaussian mean radius √(M N) of the meridian and prime-vertical curvatures: the sphere that best matches the
  // local surface in all azimuths, which is what a spherically symmetric atmosphere around the observer needs.
  const e2 = WGS84_F * (2 - WGS84_F),
    s2 = Math.sin(phi) ** 2;
  const m = (a * (1 - e2)) / (1 - e2 * s2) ** 1.5,
    n = a / Math.sqrt(1 - e2 * s2);
  return Math.sqrt(m * n);
}
