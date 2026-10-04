import type { AppModel } from "../app/model";
import type { ObserverLocation } from "../astronomy/locations";
import type { SceneLayers } from "../createStellariumScene";
import { isLocale, type Locale } from "../i18n/locale.ts";
import { chooseBrowserLocale } from "../i18n/browser.ts";
import { validCalibration, type DisplayCalibration, type ProjectionMode } from "../observation/projection.ts";
import { DEFAULT_DISPLAY_PROFILE, validDisplayProfile, type DisplayProfile } from "../observation/lighting.ts";

export const PREFERENCES_KEY = "stellune:preferences:v1";
export interface Preferences {
  version: 1;
  observer: ObserverLocation;
  layers: SceneLayers;
  optics: "eye" | "camera" | "telescope";
  exposure: number;
  limitingMagnitude: number;
  date: string;
  timeScale: number;
  locale?: Locale;
  projection?: ProjectionMode;
  displayCalibration?: DisplayCalibration;
  weatherEnabled?: boolean;
  displayProfile?: DisplayProfile;
}

const bounded = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= min &&
  value <= max;

export function parsePreferences(source: string): Preferences | null {
  try {
    const value = JSON.parse(source);

    if (!value || value.version !== 1 || !value.observer || !value.layers)
      return null;

    if (value.locale !== undefined && !isLocale(value.locale)) return null;
    if (value.weatherEnabled !== undefined && typeof value.weatherEnabled !== "boolean") return null;
    if (value.displayProfile !== undefined && !validDisplayProfile(value.displayProfile)) return null;
    if(value.projection !== undefined && !["human-wide","true-scale","survey"].includes(value.projection)) return null;
    if(value.displayCalibration !== undefined && (!value.displayCalibration || !validCalibration(value.displayCalibration))) return null;
    const location = value.observer;

    if (
      typeof location.name !== "string" ||
      location.name.length > 100 ||
      !bounded(location.latitude, -90, 90) ||
      !bounded(location.longitude, -180, 180) ||
      !bounded(location.elevation, -500, 10000) ||
      !["eye", "camera", "telescope"].includes(value.optics) ||
      !bounded(value.exposure, -4, 4) ||
      !bounded(value.limitingMagnitude, 1, 6.5) ||
      !bounded(value.timeScale, -1000000, 1000000) ||
      typeof value.date !== "string" ||
      !bounded(
        Date.parse(value.date),
        Date.UTC(1900, 0, 1),
        Date.UTC(2100, 11, 31, 23, 59, 59),
      )
    )
      return null;

    const keys = [
      "atmosphere",
      "constellations",
      "grid",
      "landscape",
      "labels",
      "milkyWay",
    ] as const;

    if (!keys.every((key) => typeof value.layers[key] === "boolean"))
      return null;

    return {
      version: 1,
      observer: {
        name: location.name,
        latitude: location.latitude,
        longitude: location.longitude,
        elevation: location.elevation,
      },
      layers: Object.fromEntries(
        keys.map((key) => [key, value.layers[key]]),
      ) as SceneLayers,
      optics: value.optics,
      exposure: value.exposure,
      limitingMagnitude: value.limitingMagnitude,
      date: new Date(value.date).toISOString(),
      timeScale: value.timeScale,
      ...(isLocale(value.locale) ? { locale: value.locale } : {}),
      ...(value.projection ? { projection: value.projection } : {}),
      ...(value.displayCalibration ? { displayCalibration: value.displayCalibration } : {}),
      ...(typeof value.weatherEnabled === "boolean" ? { weatherEnabled: value.weatherEnabled } : {}),
      ...(value.displayProfile ? { displayProfile: value.displayProfile } : {}),
    };
  } catch {
    return null;
  }
}

export function capturePreferences(model: AppModel): Preferences {
  return {
    version: 1,
    locale: model.i18n.locale(),
    observer: model.observer.current(),
    layers: model.settings.layers(),
    optics: model.settings.optics(),
    projection: model.settings.projection(),
    displayCalibration: model.settings.displayCalibration(),
    weatherEnabled: model.weather.enabled(),
    displayProfile: model.settings.displayProfile(),
    exposure: model.settings.exposure(),
    limitingMagnitude: model.settings.limitingMagnitude(),
    date: model.sky.date().toISOString(),
    timeScale: model.time.scale(),
  };
}

export function applyPreferences(
  model: AppModel,
  value: Preferences,
  restoreLanguage = false,
) {
  if (restoreLanguage && value.locale) chooseBrowserLocale(model, value.locale);
  model.observer.change(value.observer);
  model.time.changeDate(new Date(value.date));
  model.time.setRate(value.timeScale);
  for (const key of Object.keys(value.layers) as (keyof SceneLayers)[]) {
    model.settings.changeLayer(key, value.layers[key]);
  }
  model.settings.setOptics(value.optics);
  model.weather.setEnabled(value.weatherEnabled ?? true);
  model.settings.setDisplayProfile(value.displayProfile ?? DEFAULT_DISPLAY_PROFILE);
  if(value.displayCalibration) model.settings.setDisplayCalibration(value.displayCalibration);
  if(value.projection) model.settings.setProjection(value.projection);
  model.settings.setExposure(value.exposure);
  model.settings.setLimitingMagnitude(value.limitingMagnitude);
}

/** Restore after hydration, before creating the scene; write at most once per second. */
export function connectPreferences(
  model: AppModel,
  report: (message: string) => void,
) {
  try {
    const source = localStorage.getItem(PREFERENCES_KEY);
    const saved = source ? parsePreferences(source) : null;
    if (saved) applyPreferences(model, saved);
  } catch {
    report("The browser does not allow saving settings.");
  }
  let previous = "";
  const save = () => {
    try {
      const source = JSON.stringify(capturePreferences(model));
      if (source !== previous) localStorage.setItem(PREFERENCES_KEY, source);
      previous = source;
    } catch {
      report("Could not save settings. Export them to a file.");
    }
  };
  const timer = window.setInterval(save, 1000);
  const onVisibility = () => {
    if (document.visibilityState === "hidden") save();
  };
  window.addEventListener("pagehide", save);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    save();
    window.clearInterval(timer);
    window.removeEventListener("pagehide", save);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
