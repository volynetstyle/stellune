import {
  Body,
  Equator,
  Horizon,
  Illumination,
  Observer,
  Rotation_EQJ_HOR,
  SearchRiseSet,
  SearchAltitude,
  MoonPhase,
  SiderealTime,
} from 'astronomy-engine';
import type { ObserverLocation } from './locations.ts';

export { LOCATIONS } from './locations.ts';
export type { ObserverLocation } from './locations.ts';
export { equatorialDirection } from './coordinates.ts';

export const BODY_CONFIG = [
  {
    body: Body.Sun,
    name: 'Sun',
    color: '#fff1d2',
    radiusKm: 695_700,
  },
  {
    body: Body.Moon,
    name: 'Moon',
    color: '#c9c7c2',
    radiusKm: 1_737.4,
  },
  {
    body: Body.Mercury,
    name: 'Mercury',
    color: '#9d9690',
    radiusKm: 2_439.7,
  },
  {
    body: Body.Venus,
    name: 'Venus',
    color: '#e8d5a7',
    radiusKm: 6_051.8,
  },
  {
    body: Body.Mars,
    name: 'Mars',
    color: '#c96f50',
    radiusKm: 3_389.5,
  },
  {
    body: Body.Jupiter,
    name: 'Jupiter',
    color: '#c9b39b',

    meanRadiusKm: 69_911,
    equatorialRadiusKm: 71_492,
    polarRadiusKm: 66_854,
  },
  {
    body: Body.Saturn,
    name: 'Saturn',
    color: '#d6c38f',

    meanRadiusKm: 58_232,
    equatorialRadiusKm: 60_268,
    polarRadiusKm: 54_364,
  },
  {
    body: Body.Uranus,
    name: 'Uranus',
    color: '#a7d7d5',

    meanRadiusKm: 25_362,
    equatorialRadiusKm: 25_559,
    polarRadiusKm: 24_973,
  },
  {
    body: Body.Neptune,
    name: 'Neptune',
    color: '#76b5c2',

    meanRadiusKm: 24_622,
    equatorialRadiusKm: 24_764,
    polarRadiusKm: 24_341,
  },
] as const;

export type SolarBody = (typeof BODY_CONFIG)[number]['body'];
export interface BodyPosition {
  id: SolarBody;
  name: string;
  color: string;
  azimuth: number;
  altitude: number;
  ra: number;
  dec: number;
  distanceAu: number;
  magnitude: number;
  illumination: number;
  angularRadius: number;
}

export function validateLocation(location: ObserverLocation): ObserverLocation {
  if (![location.latitude, location.longitude, location.elevation].every(Number.isFinite)) {
    throw new RangeError('Coordinates must be finite numbers.');
  }
  if (
    Math.abs(location.latitude) > 90 ||
    Math.abs(location.longitude) > 180 ||
    location.elevation < -500 ||
    location.elevation > 10000
  ) {
    throw new RangeError('Latitude: −90…90°, longitude: −180…180°, elevation: −500…10,000 m.');
  }
  return { ...location };
}

export function createObserver(location: ObserverLocation) {
  return new Observer(location.latitude, location.longitude, location.elevation);
}

export type BodyEphemeris = Omit<BodyPosition, 'azimuth' | 'altitude'>;

/** Expensive topocentric coordinates and photometry, with light time and aberration. */
export function calculateBodyEphemerides(date: Date, location: ObserverLocation): BodyEphemeris[] {
  const observer = createObserver(location);
  return BODY_CONFIG.map((config) => {
    const equator = Equator(config.body, date, observer, true, true);
    const light = Illumination(config.body, date);
    return {
      id: config.body,
      name: config.name,
      color: config.color,
      ra: equator.ra,
      dec: equator.dec,
      distanceAu: equator.dist,
      magnitude: light.mag,
      illumination: light.phase_fraction,
      angularRadius: Math.asin(config.radius / (equator.dist * 149597870.7)),
    };
  });
}

/** Cheap local orientation of the cached equatorial coordinates. */
export function orientBodies(
  date: Date,
  location: ObserverLocation,
  ephemerides: readonly BodyEphemeris[],
  atmosphere = true,
): BodyPosition[] {
  const observer = createObserver(location);
  const positions = new Array<BodyPosition>(ephemerides.length);
  for (let i = 0; i < ephemerides.length; i++) {
    const body = ephemerides[i]!;
    const horizon = Horizon(date, observer, body.ra, body.dec, atmosphere ? 'normal' : '');
    positions[i] = { ...body, azimuth: horizon.azimuth, altitude: horizon.altitude };
  }
  return positions;
}

/** Exact observation at a single instant, without temporal caching. */
export function calculateBodies(
  date: Date,
  location: ObserverLocation,
  atmosphere = true,
): BodyPosition[] {
  return orientBodies(date, location, calculateBodyEphemerides(date, location), atmosphere);
}

/** Astronomy Engine HOR is north/west/up; Three.js uses right-handed east/up/south. */
export function equatorialToHorizontalMatrix(date: Date, location: ObserverLocation): number[] {
  const r = Rotation_EQJ_HOR(date, createObserver(location)).rot;
  return [
    -r[0]![1]!,
    -r[1]![1]!,
    -r[2]![1]!,
    0,
    r[0]![2]!,
    r[1]![2]!,
    r[2]![2]!,
    0,
    -r[0]![0]!,
    -r[1]![0]!,
    -r[2]![0]!,
    0,
    0,
    0,
    0,
    1,
  ];
}

export function localSiderealHours(date: Date, location: ObserverLocation) {
  return (((SiderealTime(date) + location.longitude / 15) % 24) + 24) % 24;
}

export function moonPhaseName(date: Date) {
  const phase = MoonPhase(date);
  if (phase < 10 || phase > 350) return 'New Moon';
  if (phase < 80) return 'Waxing crescent';
  if (phase < 100) return 'First quarter';
  if (phase < 170) return 'Waxing gibbous';
  if (phase < 190) return 'Full Moon';
  if (phase < 260) return 'Waning gibbous';
  if (phase < 280) return 'Last quarter';
  return 'Waning crescent';
}

export interface NightEvents {
  sunset: Date | null;
  sunrise: Date | null;
  darkness: Date | null;
}

/** Next events in the following 48 hours. Null also covers polar day/night. */
export function calculateNightEvents(date: Date, location: ObserverLocation): NightEvents {
  const observer = createObserver(location);
  return {
    sunset: SearchRiseSet(Body.Sun, observer, -1, date, 2)?.date ?? null,
    sunrise: SearchRiseSet(Body.Sun, observer, 1, date, 2)?.date ?? null,
    darkness: SearchAltitude(Body.Sun, observer, -1, date, 2, -18)?.date ?? null,
  };
}
