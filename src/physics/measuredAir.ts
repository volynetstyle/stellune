// From what is measured at a place to the settings of the model (atmosphere.ts), which are those of sea level. Only the
// model's own formulas are turned round, so that at the height of a measurement it gives that measurement back.
import {
  CLEAR_SKY,
  FREE_TROPOSPHERE,
  G0_M_OVER_R,
  geopotential,
  R0,
  STANDARD_TEMPERATURE,
  temperatureAt,
  type AtmosphereSettings,
} from './atmosphere.ts';

export interface MeasuredAir {
  /** Air temperature, K, and pressure, Pa, at this height above sea level, km. */
  readonly weather?: { readonly heightKm: number; readonly temperature: number; readonly pressure: number };
  /** Optical depth at 550 nm of all the aerosol above this height, km. */
  readonly aerosol?: { readonly heightKm: number; readonly depth: number };
  /** Total column, Dobson units. */
  readonly ozone?: number;
}

/** The largest aerosol depth above the observer that the model is held against, at 550 nm. */
const DEEPEST = 0.6;
const between = (x: number, low: number, high: number) => Math.max(low, Math.min(high, x));
const nearest = (x: number, step: number) => Number((Math.round(x / step) * step).toFixed(6));

/** The sea-level temperature with which temperatureAt() gives this one at a height. */
export function seaLevelTemperature(temperature: number, heightKm: number) {
  // The difference from the standard atmosphere fades out over the troposphere.
  const share = 1 - geopotential(heightKm) / 11;
  return STANDARD_TEMPERATURE + (temperature - temperatureAt(heightKm, CLEAR_SKY)) / share;
}

/** The sea-level pressure with which the hydrostatic column of atmosphereProfile() has this one at a height. */
export function seaLevelPressure(pressure: number, heightKm: number, settings: AtmosphereSettings) {
  const step = 0.01;
  let fall = 0;
  for (let i = 0; i * step < heightKm; i++) {
    const z = (i + 0.5) * step,
      part = Math.min(1, heightKm / step - i);
    fall += part * (G0_M_OVER_R / temperatureAt(z, settings)) * step * (R0 / (R0 + z)) ** 2;
  }
  return pressure * Math.exp(fall);
}

/** The free troposphere's background and the stratosphere above a height, optical depth at 550 nm. */
function background(heightKm: number) {
  const { bottomKm, topKm, scaleHeightKm } = FREE_TROPOSPHERE,
    left = (z: number) => Math.exp(-z / scaleHeightKm) - Math.exp(-topKm / scaleHeightKm);
  const share = left(between(heightKm, bottomKm, topKm)) / left(bottomKm);
  return CLEAR_SKY.freeTroposphereDepth * share + CLEAR_SKY.stratosphericDepth;
}

/**
 * The settings for an observer at a height. What is not measured stays that of the clear standard atmosphere. The
 * steps are finer than the measurements, and keep their noise from making new air every hour.
 */
export function measuredAir(observerKm: number, { weather, aerosol, ozone }: MeasuredAir): AtmosphereSettings {
  let settings = CLEAR_SKY;
  if (weather) {
    const temperature = nearest(between(seaLevelTemperature(weather.temperature, weather.heightKm), 200, 330), 1),
      warm = { ...settings, temperature };
    const pressure = nearest(seaLevelPressure(weather.pressure, weather.heightKm, warm), 100);
    settings = { ...warm, pressure: between(pressure, 85_000, 110_000) };
  }
  if (aerosol) {
    const H = settings.aerosolScaleHeightKm;
    // The rest is in the boundary layer, whose depth the model counts from sea level.
    const fromSea = Math.max(0, aerosol.depth - background(aerosol.heightKm)) * Math.exp(aerosol.heightKm / H);
    const aerosolDepth = nearest(Math.min(fromSea, DEEPEST * Math.exp(observerKm / H)), 0.01);
    settings = { ...settings, aerosolDepth };
  }
  if (ozone !== undefined) settings = { ...settings, ozone: nearest(between(ozone, 60, 600), 5) };
  return settings;
}
