// An artificial satellite as it is seen from a place: where, how far, and how much of the Sun shines on it. Everything here is
// geometry without air. How bright it looks is not told: that needs a measurement of the satellite (spec/satellites.md).
//
// The whole is done on axes that go with the Earth and do not turn (GCRS). Light goes straight there as well, and the satellite
// and the observer both take part in the way of the Earth around the Sun. So that way displaces nothing between them, and only
// the turning of the Earth aberrates: 0.3″, where a star is displaced by 20″.
import { nearShadowAngles, shadowInto, type ShadowAngles } from '../physics/eclipse.ts';
import { BAND_COUNT } from '../physics/spectralData.ts';
import { aberrateInPlace, C_KM_S } from './apparent.ts';
import { EARTH_ROTATION_RAD_S, EME2000_TO_GCRS, type ObserverFrame } from './earth.ts';
import { NAIF, type EphemerisChunk } from './ephemeris.ts';
import type { Orbit } from './orbit.ts';
import type { Instant } from './time.ts';
import { angle, mul, mulInto, norm, scaleInto, type Vec3 } from './vec.ts';

export interface ObservedSatellite {
  /** Apparent airless direction, ENU. */
  readonly direction: Vec3;
  readonly distanceKm: number;
  /** Unit vector from the satellite toward the Sun, ENU. */
  readonly toSun: Vec3;
  /** Sun–satellite–observer angle, radians. */
  readonly phaseAngle: number;
  /** How far the centre of the Sun is above the limb of the solid Earth, seen from the satellite, in radii of the Sun: from 1
   *  on it shines whole, from −1 on not at all. */
  readonly daylight: number;
  /** The share of the Sun's light that reaches it, per band. The air at the Earth's limb is not in it: that reddens and dims
   *  the last of the light, and bends a little of it into the shadow. */
  readonly sunlight: Float64Array;
  /** No faster than this over the sky, radians a second: as fast as its orbit ever is over the ground, straight across the line. */
  readonly speed: number;
  /** When the state that this rests on was published, TT seconds past J2000. */
  readonly published: number;
}

// Scratch of one observation.
const state: Vec3 = [0, 0, 0],
  place: Vec3 = [0, 0, 0],
  earth: Vec3 = [0, 0, 0],
  earthVelocity: Vec3 = [0, 0, 0],
  sun: Vec3 = [0, 0, 0],
  line: Vec3 = [0, 0, 0],
  toEarth: Vec3 = [0, 0, 0],
  toSun: Vec3 = [0, 0, 0],
  angles: ShadowAngles = { sun: 0, earth: 0, separation: 0 };

/** Places the satellite and the line to it from the observer, GCRS, km, when the light left it that arrives now. */
function locate(orbit: Orbit, frame: ObserverFrame, t: Instant) {
  let distance = 0,
    piece;
  // 1.4 ms and 10 m for the space station overhead. The second round moves it by less than a millimetre.
  for (let i = 0; i < 3; i++) {
    piece = orbit.stateInto(t.ttSec - distance / C_KM_S, state);
    if (!piece) return undefined;
    mulInto(place, EME2000_TO_GCRS, state);
    for (let k = 0; k < 3; k++) line[k] = place[k]! - frame.geocentricPosition[k]!;
    distance = norm(line);
  }
  return { distance, published: piece!.published };
}

/** The Earth and the Sun from the satellite that locate() has placed, and the angles of its shadow. */
function light(chunk: EphemerisChunk, frame: ObserverFrame, t: Instant) {
  chunk.positionInto(NAIF.earth, t.tdbSec, earth, earthVelocity);
  let distance = 0;
  for (let i = 0; i < 3; i++) {
    chunk.positionInto(NAIF.sun, t.tdbSec - distance / C_KM_S, sun);
    for (let k = 0; k < 3; k++) sun[k]! -= earth[k]!;
    distance = norm(sun);
  }
  // On the axes that go with the Earth its light comes from the aberrated place, 20″ on: a tenth of a second at the limb.
  scaleInto(sun, sun, 1 / distance);
  aberrateInPlace(sun, earthVelocity);
  for (let k = 0; k < 3; k++) {
    toEarth[k] = -place[k]!;
    toSun[k] = sun[k]! * distance - place[k]!;
  }
  return nearShadowAngles({ earth: toEarth, sun: toSun, pole: frame.orientation.gcrsToEarth[2] }, angles);
}

/** The satellite from the place of `frame` at the instant `t` that it is of. Undefined where its orbit is not known. */
export function observeSatellite(
  orbit: Orbit,
  chunk: EphemerisChunk,
  frame: ObserverFrame,
  t: Instant,
): ObservedSatellite | undefined {
  const found = locate(orbit, frame, t);
  if (!found) return undefined;
  const sunlight = new Float64Array(BAND_COUNT),
    { separation, earth: limb, sun: radius } = light(chunk, frame, t);
  shadowInto(angles, sunlight);
  const phaseAngle = Math.PI - angle(toSun, line);
  scaleInto(line, line, 1 / found.distance);
  scaleInto(toSun, toSun, 1 / norm(toSun));
  return {
    direction: mul(frame.gcrsToEnu, aberrateInPlace(line, frame.geocentricVelocity)),
    distanceKm: found.distance,
    toSun: mul(frame.gcrsToEnu, toSun),
    phaseAngle,
    daylight: (separation - limb) / radius,
    sunlight,
    speed: (orbit.fastest + EARTH_ROTATION_RAD_S * orbit.farthest) / found.distance,
    published: found.published,
  };
}

/** What the search for its passes asks (passes.ts). */
export interface Sighting {
  direction: Vec3;
  distanceKm: number;
  /** How far the centre of the Sun is above the limb of the Earth, seen from it, radians. */
  sunHeight: number;
}
/** The same satellite at the same instant without the spectrum of its light, written over `out`; the height of the Sun only if
 *  `sunToo`. */
export function sightSatellite(
  orbit: Orbit,
  chunk: EphemerisChunk,
  frame: ObserverFrame,
  t: Instant,
  out: Sighting,
  sunToo = true,
): boolean {
  const found = locate(orbit, frame, t);
  if (!found) return false;
  if (sunToo) {
    const { separation, earth: limb } = light(chunk, frame, t);
    out.sunHeight = separation - limb;
  }
  scaleInto(line, line, 1 / found.distance);
  mulInto(out.direction, frame.gcrsToEnu, aberrateInPlace(line, frame.geocentricVelocity));
  out.distanceKm = found.distance;
  return true;
}
