import type { ObserverLocation } from "../astronomy/locations.ts";
import type { AtmosphereProfile } from "../observation/atmosphere.ts";

export interface WeatherSample {
  composition?: AerosolComposition;
  /** Model timestamp and physical units, independent of UI locale. */
  time: number;
  temperatureC: number;
  pressurePa: number;
  humidity: number;
  dewPointC: number | null;
  visibilityM: number | null;
  cloudCover: number;
  cloudLow: number | null;
  cloudMid: number | null;
  cloudHigh: number | null;
  precipitationMm: number | null;
  windSpeedMs: number | null;
  windDirectionDegrees: number | null;
}

export interface WeatherForecast {
  composition?: AerosolComposition[];
  location: ObserverLocation;
  fetchedAt: number;
  samples: WeatherSample[];
}

export interface AerosolComposition {
  source: "CAMS via Open-Meteo";
  time: number;
  fetchedAt: number;
  aod550: number;
}

export function compositionUrl(location: ObserverLocation): string {
  const url = new URL("https://air-quality-api.open-meteo.com/v1/air-quality");
  for (const [key, value] of Object.entries({ latitude: location.latitude, longitude: location.longitude,
    hourly: "aerosol_optical_depth", domains: "cams_global", timeformat: "unixtime", timezone: "GMT", past_days: 7, forecast_days: 5 }))
    url.searchParams.set(key, String(value));
  return url.href;
}

export function parseComposition(payload: unknown, fetchedAt: number): AerosolComposition[] {
  const root = record(payload), hourly = record(root["hourly"]), units = record(root["hourly_units"]);
  if (units["time"] !== "unixtime") return [];
  const times = hourly["time"], aod = hourly["aerosol_optical_depth"];
  if (!Array.isArray(times) || !Array.isArray(aod)) return [];
  return times.flatMap((time: unknown, i) => {
    const depth: unknown = aod[i];
    return typeof time === "number" && Number.isFinite(time) && typeof depth === "number" &&
      Number.isFinite(depth) && depth >= 0 && depth <= 10
      ? [{ source: "CAMS via Open-Meteo" as const, time: time * 1000, fetchedAt, aod550: depth }] : [];
  });
}

export type WeatherStatus = "loading" | "ready" | "cached" | "unavailable" | "outside-range" | "disabled";
export interface LocalWeatherState {
  status: WeatherStatus;
  sample: WeatherSample | null;
  fetchedAt: number | null;
}

export const WEATHER_VARIABLES = [
  "temperature_2m", "surface_pressure", "relative_humidity_2m", "dew_point_2m",
  "visibility", "cloud_cover", "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high",
  "precipitation", "wind_speed_10m", "wind_direction_10m",
] as const;

export function weatherUrl(location: ObserverLocation): string {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  for (const [key, value] of Object.entries({
    latitude: location.latitude, longitude: location.longitude, elevation: location.elevation,
    hourly: WEATHER_VARIABLES.join(","), timeformat: "unixtime", timezone: "GMT",
    wind_speed_unit: "ms", temperature_unit: "celsius", precipitation_unit: "mm",
    past_days: 7, forecast_days: 16,
  })) url.searchParams.set(key, String(value));
  return url.href;
}

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? value as Record<string, unknown> : {};

/** Reject missing core data; optional unsupported model variables remain unknown. */
export function parseWeatherForecast(payload: unknown, location: ObserverLocation, fetchedAt: number): WeatherForecast {
  const root = record(payload);
  const hourly = record(root["hourly"]);
  const units = record(root["hourly_units"]);
  if (units["time"] !== "unixtime" || units["temperature_2m"] !== "°C" ||
      units["surface_pressure"] !== "hPa" || units["relative_humidity_2m"] !== "%" ||
      units["cloud_cover"] !== "%") throw new Error("Unexpected weather units.");
  const times = hourly["time"];
  if (!Array.isArray(times)) throw new Error("Missing weather timestamps.");
  const samples: WeatherSample[] = [];
  for (let i = 0; i < times.length; i++) {
    const read = (key: string, min: number, max: number, unit?: string): number | null => {
      const values = hourly[key];
      const value: unknown = Array.isArray(values) ? values[i] : undefined;
      return (!unit || units[key] === unit) && typeof value === "number" &&
        Number.isFinite(value) && value >= min && value <= max ? value : null;
    };
    const time: unknown = times[i];
    const temperatureC = read("temperature_2m", -100, 70);
    const pressure = read("surface_pressure", 100, 1100);
    const humidity = read("relative_humidity_2m", 0, 100);
    const cloudCover = read("cloud_cover", 0, 100);
    if (typeof time !== "number" || !Number.isFinite(time) || temperatureC === null ||
        pressure === null || humidity === null || cloudCover === null) continue;
    samples.push({
      time: time * 1000, temperatureC, pressurePa: pressure * 100, humidity: humidity / 100,
      dewPointC: read("dew_point_2m", -120, 70, "°C"),
      visibilityM: read("visibility", 0, 1000000, "m"), cloudCover: cloudCover / 100,
      cloudLow: fraction(read("cloud_cover_low", 0, 100, "%")),
      cloudMid: fraction(read("cloud_cover_mid", 0, 100, "%")),
      cloudHigh: fraction(read("cloud_cover_high", 0, 100, "%")),
      precipitationMm: read("precipitation", 0, 1000, "mm"),
      windSpeedMs: read("wind_speed_10m", 0, 200, "m/s"),
      windDirectionDegrees: read("wind_direction_10m", 0, 360, "°"),
    });
  }
  samples.sort((a, b) => a.time - b.time);
  if (!samples.length) throw new Error("No valid weather samples.");
  return { location: { ...location }, fetchedAt, samples };
}

function fraction(value: number | null) { return value === null ? null : value / 100; }

/** Nearest hourly sample, with a strict half-hour bound: no extrapolated weather. */
export function weatherAt(forecast: WeatherForecast, date: Date): WeatherSample | null {
  let nearest: WeatherSample | null = null;
  let distance = Infinity;
  for (const sample of forecast.samples) {
    const delta = Math.abs(sample.time - date.getTime());
    if (delta < distance) { distance = delta; nearest = sample; }
  }
  if (distance > 1800000 || !nearest) return null;
  const composition = forecast.composition?.find(value => Math.abs(value.time - nearest!.time) <= 1800000);
  return composition ? { ...nearest, composition } : nearest;
}

/** Weather-derived optical estimate, not an aerosol or cloud measurement. */
export function weatherAtmosphere(weather: WeatherSample): AtmosphereProfile {
  const pressureRatio = weather.pressurePa / 101325;
  const temperatureK = weather.temperatureC + 273.15;
  const humidity = Math.min(0.98, weather.humidity);
  const hygroscopicGrowth = ((1 - 0.4) / (1 - humidity)) ** 0.45;
  // Koschmieder visibility at 2% contrast; remove the molecular contribution.
  // A boundary-layer height estimate converts horizontal extinction to zenith AOD.
  const aerosolOpticalDepth550 = weather.visibilityM === null
    ? Math.min(1.5, 0.045 * hygroscopicGrowth)
    : Math.min(3, Math.max(0.005,
      (3.912 / Math.max(100, weather.visibilityM) - 0.097 * pressureRatio / 8434) *
      1200 * temperatureK / 288.15));
  // Mean unresolved cloud transmission. Cover constrains statistics, not cloud geometry.
  const cloudDepth = (cover: number, depth: number) => -Math.log(1 - cover + cover * Math.exp(-depth));
  const layers = [weather.cloudLow, weather.cloudMid, weather.cloudHigh];
  const greyCloud = layers.every(value => value !== null)
    ? cloudDepth(weather.cloudLow!, 4) + cloudDepth(weather.cloudMid!, 2) + cloudDepth(weather.cloudHigh!, 0.5)
    : cloudDepth(weather.cloudCover, 3);
  return {
    rayleighOpticalDepth550: 0.097, pressureRatio, aerosolOpticalDepth550,
    angstromExponent: 1.3,
    greyOpticalDepth: 0.008 + greyCloud + Math.min(0.5, (weather.precipitationMm ?? 0) * 0.03),
  };
}

export function zenithOpticalDepth(profile: AtmosphereProfile): [number, number, number] {
  return [620, 550, 450].map(wavelength =>
    profile.rayleighOpticalDepth550 * profile.pressureRatio * (550 / wavelength) ** 4 +
    profile.aerosolOpticalDepth550 * (550 / wavelength) ** profile.angstromExponent +
    profile.greyOpticalDepth,
  ) as [number, number, number];
}
