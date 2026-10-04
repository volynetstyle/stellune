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
} from "astronomy-engine";
import type { ObserverLocation } from "./locations.ts";

export { LOCATIONS } from "./locations.ts";
export type { ObserverLocation } from "./locations.ts";
export { equatorialDirection } from "./coordinates.ts";

export const BODY_CONFIG = [
  { body: Body.Sun, name: "Солнце", color: "#ffcf79", radius: 695700 },
  { body: Body.Moon, name: "Луна", color: "#e6e9ea", radius: 1737.4 },
  { body: Body.Mercury, name: "Меркурий", color: "#c4b7a8", radius: 2439.7 },
  { body: Body.Venus, name: "Венера", color: "#fff2c7", radius: 6051.8 },
  { body: Body.Mars, name: "Марс", color: "#ee9678", radius: 3389.5 },
  { body: Body.Jupiter, name: "Юпитер", color: "#f0d4ad", radius: 69911 },
  { body: Body.Saturn, name: "Сатурн", color: "#e4cd9c", radius: 58232 },
  { body: Body.Uranus, name: "Уран", color: "#9fdde5", radius: 25362 },
  { body: Body.Neptune, name: "Нептун", color: "#84a9f1", radius: 24622 },
] as const;

export type SolarBody = (typeof BODY_CONFIG)[number]["body"];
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
  if (
    ![location.latitude, location.longitude, location.elevation].every(
      Number.isFinite,
    )
  ) {
    throw new RangeError("Координаты должны быть конечными числами.");
  }
  if (
    Math.abs(location.latitude) > 90 ||
    Math.abs(location.longitude) > 180 ||
    location.elevation < -500 ||
    location.elevation > 10000
  ) {
    throw new RangeError(
      "Широта: −90…90°, долгота: −180…180°, высота: −500…10 000 м.",
    );
  }
  return { ...location };
}

export function createObserver(location: ObserverLocation) {
  return new Observer(
    location.latitude,
    location.longitude,
    location.elevation,
  );
}

export type BodyEphemeris = Omit<BodyPosition, "azimuth" | "altitude">;

/** Expensive topocentric coordinates and photometry, with light time and aberration. */
export function calculateBodyEphemerides(
  date: Date,
  location: ObserverLocation,
): BodyEphemeris[] {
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
  return ephemerides.map((body) => {
    const horizon = Horizon(
      date,
      observer,
      body.ra,
      body.dec,
      atmosphere ? "normal" : "",
    );
    return { ...body, azimuth: horizon.azimuth, altitude: horizon.altitude };
  });
}

/** Exact observation at a single instant, without temporal caching. */
export function calculateBodies(
  date: Date,
  location: ObserverLocation,
  atmosphere = true,
): BodyPosition[] {
  return orientBodies(
    date,
    location,
    calculateBodyEphemerides(date, location),
    atmosphere,
  );
}

/** Astronomy Engine HOR is north/west/up; Three.js uses right-handed east/up/south. */
export function equatorialToHorizontalMatrix(
  date: Date,
  location: ObserverLocation,
): number[] {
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
  if (phase < 10 || phase > 350) return "Новолуние";
  if (phase < 80) return "Растущий серп";
  if (phase < 100) return "Первая четверть";
  if (phase < 170) return "Растущая Луна";
  if (phase < 190) return "Полнолуние";
  if (phase < 260) return "Убывающая Луна";
  if (phase < 280) return "Последняя четверть";
  return "Убывающий серп";
}

export interface NightEvents {
  sunset: Date | null;
  sunrise: Date | null;
  darkness: Date | null;
}

/** Next events in the following 48 hours. Null also covers polar day/night. */
export function calculateNightEvents(
  date: Date,
  location: ObserverLocation,
): NightEvents {
  const observer = createObserver(location);
  return {
    sunset: SearchRiseSet(Body.Sun, observer, -1, date, 2)?.date ?? null,
    sunrise: SearchRiseSet(Body.Sun, observer, 1, date, 2)?.date ?? null,
    darkness:
      SearchAltitude(Body.Sun, observer, -1, date, 2, -18)?.date ?? null,
  };
}
