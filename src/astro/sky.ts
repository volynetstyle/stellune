// The observed sky at one absolute instant from one place: everything the image needs, in the local ENU frame.
// Geometry here is airless; refraction belongs to the atmosphere (src/physics/refraction.ts) and is applied where
// light crosses it.
import { apparentBody, aberrate, AU_KM, observerState, type ObserverState } from './apparent.ts';
import { EARTH_RADIUS_KM, MOON_RADIUS_KM, PLANETS, planetFrame, planetMagnitude, moonFrame, SUN_RADIUS_KM, type PlanetName } from './bodies.ts';
import { observerFrame, type EarthOrientationParameters, type ObserverFrame, type Site } from './earth.ts';
import { NAIF, type Ephemeris } from './ephemeris.ts';
import { DAYS_PER_CENTURY, instant, SECONDS_PER_DAY, type Instant } from './time.ts';
import { angle, matmul, mul, norm, scale, sub, transpose, unit, type Mat3, type Vec3 } from './vec.ts';

export interface ObservedBody {
  /** Apparent airless direction, ENU. */
  readonly direction: Vec3;
  readonly distanceKm: number;
  readonly angularRadius: number;
  /** Unit vector from the body toward the Sun, ENU (light-time corrected). */
  readonly toSun: Vec3;
  /** Sun–body distance, AU. */
  readonly sunDistanceAu: number;
  /** Sun–body–observer angle, radians. */
  readonly phaseAngle: number;
  readonly illuminatedFraction: number;
  /** ENU → body-fixed axes (for surface maps and ring planes). */
  readonly enuToBody: Mat3;
}

export interface ObservedPlanet extends ObservedBody {
  readonly name: PlanetName;
  readonly magnitude: number;
  readonly colourBV: number;
  readonly radiusKm: number;
  /** Sub-observer latitude on the equator (= ring plane for Saturn), radians. */
  readonly subObserverLatitude: number;
}

export interface Sky {
  readonly instant: Instant;
  readonly site: Site;
  readonly frame: ObserverFrame;
  readonly observer: ObserverState;
  /** GCRS → ENU. */
  readonly gcrsToEnu: Mat3;
  /** Observer barycentric position, AU (for annual parallax of stars). */
  readonly observerAu: Vec3;
  /** Observer barycentric velocity / c (for aberration of stars). */
  readonly beta: Vec3;
  /** Julian years of TDB past J2000.0 (for proper motion). */
  readonly yearsSinceJ2000: number;
  readonly sun: ObservedBody;
  readonly moon: ObservedBody;
  /** Earth as seen from the Moon: fraction lit and distance, for earthshine. */
  readonly earthshine: { readonly phaseAngle: number; readonly distanceKm: number };
  readonly planets: readonly ObservedPlanet[];
}

function observe(
  ephemeris: Ephemeris, target: number, radius: number, obs: ObserverState, gcrsToEnu: Mat3, bodyFrame: Mat3 | undefined,
): ObservedBody {
  const body = apparentBody(ephemeris, target, obs);
  const direction = mul(gcrsToEnu, body.direction);
  const sunThen = ephemeris.state(NAIF.sun, obs.tdb - body.lightTime).position;
  const bodyToSun = sub(sunThen, body.position);
  const toObserver = sub(obs.position, body.position);
  const phaseAngle = target === NAIF.sun ? 0 : angle(bodyToSun, toObserver);
  return {
    direction,
    distanceKm: body.distance,
    angularRadius: Math.asin(Math.min(1, radius / body.distance)),
    toSun: target === NAIF.sun ? direction : mul(gcrsToEnu, unit(bodyToSun)),
    sunDistanceAu: target === NAIF.sun ? 0 : norm(bodyToSun) / AU_KM,
    phaseAngle,
    illuminatedFraction: (1 + Math.cos(phaseAngle)) / 2,
    enuToBody: bodyFrame ? matmul(bodyFrame, transpose(gcrsToEnu)) : transpose(gcrsToEnu),
  };
}

/** Requires the ephemeris chunk for the instant to be resident (`ephemeris.prepare`). */
export function observeSky(ephemeris: Ephemeris, site: Site, utcMs: number, eop: EarthOrientationParameters = {}): Sky {
  const t = instant(utcMs, eop.dut1 ?? 0);
  const frame = observerFrame(site, t, eop);
  const obs = observerState(ephemeris, t.tdbSec, frame.geocentricPosition, frame.geocentricVelocity);
  const gcrsToEnu = frame.gcrsToEnu;
  const d = t.tdbSec / SECONDS_PER_DAY, T = d / DAYS_PER_CENTURY;

  const sun = observe(ephemeris, NAIF.sun, SUN_RADIUS_KM, obs, gcrsToEnu, undefined);
  const moon = observe(ephemeris, NAIF.moon, MOON_RADIUS_KM, obs, gcrsToEnu, moonFrame(d, T));

  // Earth seen from the Moon (for earthshine): phase angle at the Earth between the Sun and the Moon.
  const earth = ephemeris.state(NAIF.earth, t.tdbSec).position;
  const moonPos = ephemeris.state(NAIF.moon, t.tdbSec).position;
  const sunPos = obs.sun;
  const earthshine = { phaseAngle: angle(sub(sunPos, earth), sub(moonPos, earth)), distanceKm: norm(sub(moonPos, earth)) };

  const planets = PLANETS.map((p): ObservedPlanet => {
    const bodyFrame = planetFrame(p.name, d, T);
    const o = observe(ephemeris, p.naif, p.radius[0], obs, gcrsToEnu, bodyFrame);
    // Sub-observer latitude: the body's +Z axis (pole, a row of ENU → body) against the body-to-observer direction.
    const pole = o.enuToBody[2];
    const subObserverLatitude = Math.asin(Math.max(-1, Math.min(1, -(pole[0] * o.direction[0] + pole[1] * o.direction[1] + pole[2] * o.direction[2]))));
    const phaseDeg = (o.phaseAngle * 180) / Math.PI;
    return {
      ...o,
      name: p.name,
      radiusKm: p.radius[0],
      colourBV: p.colourBV,
      subObserverLatitude,
      magnitude: planetMagnitude(p.name, o.sunDistanceAu, o.distanceKm / AU_KM, phaseDeg, subObserverLatitude),
    };
  });

  return {
    instant: t,
    site,
    frame,
    observer: obs,
    gcrsToEnu,
    observerAu: scale(obs.position, 1 / AU_KM),
    beta: scale(obs.velocity, 1 / 299792.458),
    yearsSinceJ2000: t.tdbSec / (365.25 * SECONDS_PER_DAY),
    sun,
    moon,
    earthshine,
    planets,
  };
}

/** Apparent ENU direction of a star from its J2000 ICRS direction, proper motion (rad/yr vector) and parallax (rad). */
export function starDirection(sky: Sky, u: Vec3, motion: Vec3, parallax: number): Vec3 {
  const t = sky.yearsSinceJ2000;
  const p = unit([
    u[0] + motion[0] * t - parallax * sky.observerAu[0],
    u[1] + motion[1] * t - parallax * sky.observerAu[1],
    u[2] + motion[2] * t - parallax * sky.observerAu[2],
  ]);
  return mul(sky.gcrsToEnu, aberrate(p, scale(sky.beta, 299792.458)));
}

export { EARTH_RADIUS_KM };
