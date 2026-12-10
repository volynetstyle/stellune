// Earth orientation and the observer's place.
//
// GCRS → mean J2000 (frame bias, IERS 2003) → true equator and equinox of date (IAU 2006 precession and IAU 2000B
// nutation, via Astronomy Engine) → terrestrial (GAST from the Earth rotation angle of UT1) → local East/North/Up.
// Polar motion (< 0.5″) is not applied. The horizon frame used everywhere is ENU: x east, y north, z up (geodetic).
import { AstroTime, Rotation_EQJ_EQD, SiderealTime } from "astronomy-engine";
import type { Instant } from "./time.ts";
import {
  ARCSEC,
  DEG,
  matmul,
  mul,
  rotZ,
  transpose,
  type Mat3,
  type Vec3,
} from "./vec.ts";

export const WGS84_A_KM = 6378.137;
export const WGS84_F = 1 / 298.257223563;
export const EARTH_ROTATION_RAD_S = 7.292115146706979e-5;

/** IERS Conventions 2003 frame bias: GCRS → mean equator and equinox of J2000 (first order, < 1e-14 rad error). */
const XI0 = -0.016617 * ARCSEC,
  ETA0 = -0.0068192 * ARCSEC,
  DA0 = -0.0146 * ARCSEC;
const FRAME_BIAS: Mat3 = [
  [1, DA0, -XI0],
  [-DA0, 1, -ETA0],
  [XI0, ETA0, 1],
];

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

export interface EarthOrientation {
  /** GCRS → true equator and equinox of date. */
  readonly gcrsToTrue: Mat3;
  /** Greenwich apparent sidereal time, radians. */
  readonly gast: number;
  /** GCRS → Earth-fixed. */
  readonly gcrsToEarth: Mat3;
}

export function earthOrientation(t: Instant): EarthOrientation {
  // Astronomy Engine times carry UT1 days (rotation) and TT days (precession, nutation) since J2000.
  const time = new AstroTime(t.ut1Days);
  (time as { tt: number }).tt = t.ttSec / 86400;
  const rot = Rotation_EQJ_EQD(time).rot as unknown as number[][];
  // Astronomy Engine applies out[j] = Σ_i rot[i][j] v[i]; in row-major form that is the transpose.
  const precessionNutation: Mat3 = [
    [rot[0]![0]!, rot[1]![0]!, rot[2]![0]!],
    [rot[0]![1]!, rot[1]![1]!, rot[2]![1]!],
    [rot[0]![2]!, rot[1]![2]!, rot[2]![2]!],
  ];
  const gcrsToTrue = matmul(precessionNutation, FRAME_BIAS);
  const gast = SiderealTime(time) * 15 * DEG;
  return { gcrsToTrue, gast, gcrsToEarth: matmul(rotZ(gast), gcrsToTrue) };
}

export interface ObserverFrame {
  readonly site: Site;
  readonly orientation: EarthOrientation;
  /** GCRS → ENU at the site. */
  readonly gcrsToEnu: Mat3;
  /** Geocentric position and velocity of the observer in GCRS, km and km/s. */
  readonly geocentricPosition: Vec3;
  readonly geocentricVelocity: Vec3;
}

export function observerFrame(site: Site, t: Instant): ObserverFrame {
  const orientation = earthOrientation(t);
  const fixed = siteEarthFixed(site);
  const earthToGcrs = transpose(orientation.gcrsToEarth);
  const geocentricPosition = mul(earthToGcrs, fixed);
  // Rotation about the true pole: v = ω ẑ × r in the terrestrial frame, rotated with the position.
  const w = EARTH_ROTATION_RAD_S;
  const geocentricVelocity = mul(earthToGcrs, [-w * fixed[1], w * fixed[0], 0]);
  return {
    site,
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

/** Geocentric radius of the WGS84 ellipsoid at a geodetic latitude, km: the local sphere of the atmosphere model. */
export function localEarthRadius(latitude: number): number {
  const phi = latitude * DEG,
    a = WGS84_A_KM;
  // Gaussian mean radius √(M N) of the meridian and prime-vertical curvatures: the sphere that best matches the
  // local surface in all azimuths, which is what a spherically symmetric atmosphere around the observer needs.
  const e2 = WGS84_F * (2 - WGS84_F),
    s2 = Math.sin(phi) ** 2;
  const m = (a * (1 - e2)) / (1 - e2 * s2) ** 1.5,
    n = a / Math.sqrt(1 - e2 * s2);
  return Math.sqrt(m * n);
}
