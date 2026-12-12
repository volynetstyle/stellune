// Apparent places (IERS Conventions; USNO Circular 179 ch. 7): light time, gravitational light deflection by the
// Sun and relativistic aberration for the observer's barycentric velocity. Everything in float64, GCRS axes, km.
import { NAIF, type EphemerisChunk } from './ephemeris.ts';
import { add, dot, norm, scale, sub, unit, type Vec3 } from './vec.ts';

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
  const sun = ephemeris.state(NAIF.sun, tdb).position;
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

/** Gravitational bending. q is the heliocentric source direction, equal to p for distant stars.
 *  Bound the denominator inside the solar disc as in ERFA ldsun (about 5′ at 1 AU). */
export function solarDeflection(observer: ObserverState, p: Vec3, q: Vec3 = p): Vec3 {
  const e = observer.fromSun;
  const factor = observer.deflection / Math.max(1e-6, 1 + dot(q, e));
  return unit(add(p, scale(sub(scale(e, dot(p, q)), scale(q, dot(e, p))), factor)));
}

/** Relativistic aberration: direction p of incoming light (toward the source) for an observer moving at v. */
export function aberrate(p: Vec3, velocity: Vec3): Vec3 {
  const beta = scale(velocity, 1 / C_KM_S);
  const b2 = dot(beta, beta),
    inverseGamma = Math.sqrt(1 - b2),
    pb = dot(p, beta);
  return unit(scale(add(scale(p, inverseGamma), scale(beta, 1 + pb / (1 + inverseGamma))), 1 / (1 + pb)));
}

export interface ApparentBody {
  /** Apparent unit direction in GCRS (proper direction of arrival, observer at rest frame). */
  readonly direction: Vec3;
  /** Geometric distance at the retarded time, km. */
  readonly distance: number;
  /** Light time, s. */
  readonly lightTime: number;
  /** Barycentric position of the body at the retarded time, km. */
  readonly position: Vec3;
  /** Target → Sun at emission (km). */
  readonly toSun: Vec3;
}

export function apparentBody(ephemeris: EphemerisChunk, target: number, observer: ObserverState): ApparentBody {
  let lightTime = 0,
    distance = 0,
    position: Vec3 = observer.position,
    relative: Vec3 = [0, 0, 0];
  for (let i = 0; i < 4; i++) {
    position = ephemeris.state(target, observer.tdb - lightTime).position;
    relative = sub(position, observer.position);
    distance = norm(relative);
    const next = distance / C_KM_S;
    if (next === lightTime) break;
    lightTime = next;
  }
  let p = scale(relative, 1 / distance);
  let toSun: Vec3 = [0, 0, 0];
  if (target !== NAIF.sun) {
    toSun = sub(ephemeris.state(NAIF.sun, observer.tdb - lightTime).position, position);
    p = solarDeflection(observer, p, scale(unit(toSun), -1));
  }
  return { direction: aberrate(p, observer.velocity), distance, lightTime, position, toSun };
}
