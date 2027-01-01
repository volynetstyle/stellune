// The observed sky at one absolute instant from one place: everything the image needs, in the local ENU frame.
// Geometry here is airless; refraction belongs to the atmosphere (src/physics/refraction.ts) and is applied where
// light crosses it.
import {
  apparentBody,
  aberrateInPlace,
  createApparent,
  AU_KM,
  C_KM_S,
  observerState,
  deflectInPlace,
  type ObserverState,
} from './apparent.ts';
import {
  MOON_RADIUS_KM,
  PLANETS,
  planetFrame,
  planetMagnitude,
  moonFrame,
  SUN_RADIUS_KM,
  type PlanetName,
} from './bodies.ts';
import { observerFrame, type EarthOrientationParameters, type ObserverFrame, type Site } from './earth.ts';
import { earthshineGeometry, type EarthshineGeometry } from '../physics/earthshine.ts';
import type { ShadowState } from '../physics/eclipse.ts';
import { stationMagnitude } from '../physics/stationLight.ts';
import { NAIF, type Ephemeris, type EphemerisChunk } from './ephemeris.ts';
import type { Orbit } from './orbit.ts';
import { observeSatellite, type ObservedSatellite } from './satellite.ts';
import { DAYS_PER_CENTURY, instant, SECONDS_PER_DAY, type Instant } from './time.ts';
import {
  angle,
  DEG,
  dot,
  identity,
  matmulTransposed,
  mul,
  norm,
  scale,
  scaleInto,
  sub,
  transpose,
  type Mat3,
  type Vec3,
} from './vec.ts';

/** ICRS → Galactic (Hipparcos, ESA 1997 vol. 1 §1.5.3). */
export const ICRS_TO_GALACTIC: Mat3 = [
  [-0.0548755604162154, -0.873437090234885, -0.4838350155487132],
  [0.4941094278755837, -0.4448296299600112, 0.7469822444972189],
  [-0.8676661490190047, -0.1980763734312015, 0.4559837761750669],
];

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
}

export interface ObservedStation extends ObservedSatellite {
  /** V outside the air: an estimate from six measured passes (physics/stationLight.ts). Undefined in the shadow of the Earth. */
  readonly magnitude: number | undefined;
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
  /** Earth as seen from the Moon, with the observer on its disc. */
  readonly earthshine: EarthshineGeometry;
  /**
   * The Earth's shadow at the Moon when the observed moonlight left it (moon.eclipseShadow): GCRS axes, km. Only
   * while the Moon is within ECLIPSE_PHASE of opposition; never in the shadow otherwise.
   */
  readonly shadow?: ShadowState;
  readonly planets: readonly ObservedPlanet[];
  /** The International Space Station, where its way is known and somebody has asked for it. */
  readonly station?: ObservedStation;
}

// Private scratch of one observation. A published Sky owns everything it refers to.
const apparent = createApparent(),
  bodyAxes = identity(),
  toObserver: Vec3 = [0, 0, 0],
  sunward: Vec3 = [0, 0, 0],
  starward: Vec3 = [0, 0, 0];

function observe(
  ephemeris: EphemerisChunk,
  target: number,
  radius: number,
  obs: ObserverState,
  gcrsToEnu: Mat3,
  planet?: PlanetName,
): ObservedBody {
  const body = apparentBody(ephemeris, target, obs, apparent);
  const direction = mul(gcrsToEnu, body.direction);
  const d = (obs.tdb - body.lightTime) / SECONDS_PER_DAY;
  const T = d / DAYS_PER_CENTURY;
  const bodyFrame = planet
    ? planetFrame(planet, d, T, bodyAxes)
    : target === NAIF.moon
      ? moonFrame(d, T, bodyAxes)
      : undefined;
  const bodyToSun = body.toSun;
  for (let i = 0; i < 3; i++) toObserver[i] = obs.position[i]! - body.position[i]!;
  const phaseAngle = target === NAIF.sun ? 0 : angle(bodyToSun, toObserver);
  return {
    direction,
    distanceKm: body.distance,
    angularRadius: Math.asin(Math.min(1, radius / body.distance)),
    toSun: target === NAIF.sun ? direction : mul(gcrsToEnu, scaleInto(sunward, bodyToSun, 1 / norm(bodyToSun))),
    sunDistanceAu: target === NAIF.sun ? 0 : norm(bodyToSun) / AU_KM,
    phaseAngle,
    illuminatedFraction: (1 + Math.cos(phaseAngle)) / 2,
    enuToBody: bodyFrame ? matmulTransposed(bodyFrame, gcrsToEnu) : transpose(gcrsToEnu),
  };
}

/** Requires the ephemeris chunk for the instant to be resident (`ephemeris.prepare`). */
export function observeSky(ephemeris: Ephemeris, site: Site, utcMs: number, eop: EarthOrientationParameters = {}): Sky {
  const t = instant(utcMs, eop.dut1 ?? 0);
  return observeSkyAt(ephemeris.chunk(t.tdbSec), site, t, eop);
}

/** Observe at an instant for which the caller has already resolved the ephemeris chunk. `station`: the way of the space station. */
export function observeSkyAt(
  chunk: EphemerisChunk,
  site: Site,
  t: Instant,
  eop: EarthOrientationParameters,
  station?: Orbit,
): Sky {
  const frame = observerFrame(site, t, eop);
  // The chunk's two-day margins cover every retarded epoch, even just after a decade boundary.
  const obs = observerState(chunk, t.tdbSec, frame.geocentricPosition, frame.geocentricVelocity);
  const gcrsToEnu = frame.gcrsToEnu;

  const sun = observe(chunk, NAIF.sun, SUN_RADIUS_KM, obs, gcrsToEnu);
  const moon = observe(chunk, NAIF.moon, MOON_RADIUS_KM, obs, gcrsToEnu);
  const moonLightTime = apparent.lightTime; // the shared scratch holds the Moon only until the next body

  const earth = sub(obs.position, frame.geocentricPosition);
  const moonPos = chunk.positionInto(NAIF.moon, t.tdbSec, [0, 0, 0]);
  const sunPos = obs.sun;
  const earthshine = earthshineGeometry(sub(moonPos, earth), sub(sunPos, earth), frame.geocentricPosition);

  const gcrsToEarth = frame.orientation.gcrsToEarth;
  const shadow =
    moon.phaseAngle < ECLIPSE_PHASE ? shadowGeometry(chunk, obs.tdb - moonLightTime, gcrsToEarth[2]) : undefined;

  const yearsSinceJ2000 = t.tdbSec / (365.25 * SECONDS_PER_DAY);
  const planets = PLANETS.map((p): ObservedPlanet => {
    const o = observe(chunk, p.naif, p.radius[0], obs, gcrsToEnu, p.name);
    // Sub-observer latitude: the body's +Z axis (pole, a row of ENU → body) against the body-to-observer direction.
    const pole = o.enuToBody[2];
    const subObserverLatitude = Math.asin(Math.max(-1, Math.min(1, -dot(pole, o.direction))));
    const solarLatitude = Math.asin(Math.max(-1, Math.min(1, dot(pole, o.toSun))));
    const phaseDeg = (o.phaseAngle * 180) / Math.PI;
    return {
      direction: o.direction,
      distanceKm: o.distanceKm,
      angularRadius: o.angularRadius,
      toSun: o.toSun,
      sunDistanceAu: o.sunDistanceAu,
      phaseAngle: o.phaseAngle,
      illuminatedFraction: o.illuminatedFraction,
      enuToBody: o.enuToBody,
      name: p.name,
      magnitude: planetMagnitude(
        p.name,
        o.sunDistanceAu,
        o.distanceKm / AU_KM,
        phaseDeg,
        subObserverLatitude,
        solarLatitude,
        2000 + yearsSinceJ2000,
      ),
    };
  });

  return {
    instant: t,
    site,
    frame,
    observer: obs,
    gcrsToEnu,
    observerAu: scale(obs.position, 1 / AU_KM),
    beta: scale(obs.velocity, 1 / C_KM_S),
    yearsSinceJ2000,
    sun,
    moon,
    earthshine,
    shadow,
    planets,
    station: station && observeStation(station, chunk, frame, t),
  };
}

/** Apparent ENU direction of a star from its J2000 ICRS direction, proper motion (rad/yr vector) and parallax (rad). */
export function starDirection(sky: Sky, u: Vec3, motion: Vec3, parallax: number): Vec3 {
  const t = sky.yearsSinceJ2000;
  // Built in place: a frame asks for some twenty of them, and only the answer is the caller's.
  const p = starward;
  for (let i = 0; i < 3; i++) p[i] = u[i]! + motion[i]! * t - parallax * sky.observerAu[i]!;
  scaleInto(p, p, 1 / norm(p));
  deflectInPlace(sky.observer, p);
  return mul(sky.gcrsToEnu, aberrateInPlace(p, sky.observer.velocity));
}

/**
 * The geometry of the Earth's shadow at the Moon, relative to the Moon's centre at `tdbAtMoon` (when its light leaves
 * toward the observer), GCRS axes, km: the Earth when the sunlight passed it on the way to the Moon, and the Sun when
 * that light left it. `pole` is the Earth's rotation axis (ITRS +Z) on the same axes.
 */
/**
 * The Moon's phase angle below which the shadow is found. The penumbra reaches 1.3° from the antisolar point and the
 * Moon's limb 0.3° beyond its centre; seen from a site, the parallax adds up to 1°.
 */
export const ECLIPSE_PHASE = 4 * DEG;

export function shadowGeometry(chunk: EphemerisChunk, tdbAtMoon: number, pole: Vec3): ShadowState {
  const moon = chunk.positionInto(NAIF.moon, tdbAtMoon, shadowMoon),
    earth = shadowEarth,
    sun = shadowSun;
  let atEarth = tdbAtMoon;
  for (let i = 0; i < 3; i++) {
    chunk.positionInto(NAIF.earth, atEarth, earth);
    atEarth = tdbAtMoon - Math.hypot(earth[0] - moon[0], earth[1] - moon[1], earth[2] - moon[2]) / C_KM_S;
  }
  let atSun = atEarth;
  for (let i = 0; i < 4; i++) {
    chunk.positionInto(NAIF.sun, atSun, sun);
    atSun = atEarth - Math.hypot(sun[0] - earth[0], sun[1] - earth[1], sun[2] - earth[2]) / C_KM_S;
  }
  return { earth: sub(earth, moon), sun: sub(sun, moon), pole: [pole[0], pole[1], pole[2]] };
}
const shadowMoon: Vec3 = [0, 0, 0],
  shadowEarth: Vec3 = [0, 0, 0],
  shadowSun: Vec3 = [0, 0, 0];

/** The space station with its estimated light; undefined where its way is not known. */
export function observeStation(
  orbit: Orbit,
  chunk: EphemerisChunk,
  frame: ObserverFrame,
  t: Instant,
): ObservedStation | undefined {
  const seen = observeSatellite(orbit, chunk, frame, t);
  return seen && { ...seen, magnitude: stationMagnitude(seen) };
}
