// Apparent places (IERS Conventions; USNO Circular 179 ch. 7): light time, gravitational light deflection by the
// Sun and relativistic aberration for the observer's barycentric velocity. Everything in float64, GCRS axes, km.
import { NAIF, type Ephemeris } from './ephemeris.ts';
import { add, dot, norm, scale, sub, unit, type Vec3 } from './vec.ts';

export const C_KM_S = 299792.458;
export const AU_KM = 149597870.7;
/** 2 G M_sun / c², km. */
const SCHWARZSCHILD_2GM_C2_KM = 2.953250077012623; //2 * 1.32712440041e11 / C_KM_S ** 2;

export interface ObserverState {
  readonly tdb: number;
  /** Barycentric position and velocity of the observer, km and km/s. */
  readonly position: Vec3;
  readonly velocity: Vec3;
  /** Barycentric position of the Sun at the instant of observation. */
  readonly sun: Vec3;
}

export function observerState(
  ephemeris: Ephemeris,
  tdb: number,
  geocentricPosition: Vec3,
  geocentricVelocity: Vec3,
): ObserverState {
  const earth = ephemeris.state(NAIF.earth, tdb);
  return {
    tdb,
    position: add(earth.position, geocentricPosition),
    velocity: add(earth.velocity, geocentricVelocity),
    sun: ephemeris.state(NAIF.sun, tdb).position,
  };
}

/** Deflection of a direction p toward a source at heliocentric direction q, for an observer at heliocentric e. */
export function solarDeflection(p: Vec3, q: Vec3, observerFromSun: Vec3): Vec3 {
  const distance = norm(observerFromSun),
    e = scale(observerFromSun, 1 / distance);
  const denominator = 1 + dot(q, e);
  if (denominator < 1e-10) return p; // source exactly behind the Sun
  const g = SCHWARZSCHILD_2GM_C2_KM / distance;
  return unit(add(p, scale(sub(scale(e, dot(p, q)), scale(q, dot(e, p))), g / denominator)));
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
}

export function apparentBody(ephemeris: Ephemeris, target: number, observer: ObserverState): ApparentBody {
  let lightTime = 0,
    position: Vec3 = observer.position,
    relative: Vec3 = [0, 0, 0];
  for (let i = 0; i < 4; i++) {
    position = ephemeris.state(target, observer.tdb - lightTime).position;
    relative = sub(position, observer.position);
    lightTime = norm(relative) / C_KM_S;
  }
  let p = unit(relative);
  if (target !== NAIF.sun) {
    const sunThen = ephemeris.state(NAIF.sun, observer.tdb - lightTime).position;
    p = solarDeflection(p, unit(sub(position, sunThen)), sub(observer.position, observer.sun));
  }
  return { direction: aberrate(p, observer.velocity), distance: norm(relative), lightTime, position };
}
