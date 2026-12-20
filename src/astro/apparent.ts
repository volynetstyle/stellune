// Apparent places (IERS Conventions; USNO Circular 179 ch. 7): light time, gravitational light deflection by the
// Sun and relativistic aberration for the observer's barycentric velocity. Everything in float64, GCRS axes, km.
import { NAIF, type EphemerisChunk } from './ephemeris.ts';
import { add, dot, norm, scale, scaleInto, sub, type Vec3 } from './vec.ts';

export const C_KM_S = 299792.458;
export const AU_KM = 149597870.7;
/** 2 G M_sun / c², km. */
const SCHWARZSCHILD_2GM_C2_KM = 2.953250077012623;

export interface ObserverState {
  readonly tdb: number;
  /** Barycentric position and velocity of the observer, km and km/s. */
  readonly position: Vec3;
  readonly velocity: Vec3;
  /** Barycentric position of the Sun at the instant of observation. */
  readonly sun: Vec3;
  /** Sun → observer unit vector and 2GM/(c²r) for light deflection, shared by all sources. */
  readonly fromSun: Vec3;
  readonly deflection: number;
}

export function observerState(
  ephemeris: EphemerisChunk,
  tdb: number,
  geocentricPosition: Vec3,
  geocentricVelocity: Vec3,
): ObserverState {
  const earth = ephemeris.state(NAIF.earth, tdb);
  const position = add(earth.position, geocentricPosition);
  const sun = ephemeris.positionInto(NAIF.sun, tdb, [0, 0, 0]);
  const relative = sub(position, sun);
  const distance = norm(relative);
  return {
    tdb,
    position,
    velocity: add(earth.velocity, geocentricVelocity),
    sun,
    fromSun: scale(relative, 1 / distance),
    deflection: SCHWARZSCHILD_2GM_C2_KM / distance,
  };
}

/** Gravitational bending in place. q is the heliocentric source direction, equal to p for distant stars.
 *  Bound the denominator inside the solar disc as in ERFA ldsun (about 5′ at 1 AU). */
export function deflectInPlace(observer: ObserverState, p: Vec3, q: Vec3 = p): Vec3 {
  const e = observer.fromSun;
  const factor = observer.deflection / Math.max(1e-6, 1 + dot(q, e));
  const pq = dot(p, q),
    ep = dot(e, p);
  for (let i = 0; i < 3; i++) p[i] = p[i]! + (e[i]! * pq - q[i]! * ep) * factor;
  return normalize(p);
}

function normalize(v: Vec3): Vec3 {
  const s = 1 / norm(v);
  v[0] *= s;
  v[1] *= s;
  v[2] *= s;
  return v;
}

/** Relativistic aberration in place. */
export function aberrateInPlace(p: Vec3, velocity: Vec3): Vec3 {
  const k = 1 / C_KM_S,
    x = velocity[0] * k,
    y = velocity[1] * k,
    z = velocity[2] * k;
  const inverseGamma = Math.sqrt(1 - (x * x + y * y + z * z));
  const pb = p[0] * x + p[1] * y + p[2] * z;
  const a = 1 + pb / (1 + inverseGamma),
    b = 1 / (1 + pb);
  p[0] = (p[0] * inverseGamma + x * a) * b;
  p[1] = (p[1] * inverseGamma + y * a) * b;
  p[2] = (p[2] * inverseGamma + z * a) * b;
  return normalize(p);
}

export interface ApparentBody {
  /** Apparent unit direction in GCRS (proper direction of arrival, observer at rest frame). */
  readonly direction: Vec3;
  /** Geometric distance at the retarded time, km. */
  distance: number;
  /** Light time, s. */
  lightTime: number;
  /** Barycentric position of the body at the retarded time, km. */
  readonly position: Vec3;
  /** Target → Sun at emission (km). */
  readonly toSun: Vec3;
}

export const createApparent = (): ApparentBody => ({
  direction: [0, 0, 0],
  distance: 0,
  lightTime: 0,
  position: [0, 0, 0],
  toSun: [0, 0, 0],
});
const heliocentric: Vec3 = [0, 0, 0];

/** The body at the instant of the observer, written over `out`. */
export function apparentBody(
  ephemeris: EphemerisChunk,
  target: number,
  observer: ObserverState,
  out = createApparent(),
): ApparentBody {
  let lightTime = 0,
    distance = 0;
  const { direction: p, position, toSun } = out;
  for (let i = 0; i < 4; i++) {
    ephemeris.positionInto(target, observer.tdb - lightTime, position);
    for (let j = 0; j < 3; j++) p[j] = position[j]! - observer.position[j]!;
    distance = norm(p);
    const next = distance / C_KM_S;
    if (next === lightTime) break;
    lightTime = next;
  }
  const inv = 1 / distance;
  for (let j = 0; j < 3; j++) p[j] = p[j]! * inv;
  if (target === NAIF.sun) toSun[0] = toSun[1] = toSun[2] = 0;
  else {
    ephemeris.positionInto(NAIF.sun, observer.tdb - lightTime, toSun);
    for (let j = 0; j < 3; j++) toSun[j] = toSun[j]! - position[j]!;
    deflectInPlace(observer, p, scaleInto(heliocentric, toSun, -1 / norm(toSun)));
  }
  aberrateInPlace(p, observer.velocity);
  out.distance = distance;
  out.lightTime = lightTime;
  return out;
}
