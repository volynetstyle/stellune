import { Refraction } from 'astronomy-engine';
import type { AtmosphereOpticalState } from '../atmosphere/state.ts';

/** Standard astronomical refraction with isothermal P/T scaling at the observer. */
export function observerRefractionScale(state: AtmosphereOpticalState): number {
  const scaleHeightKm = (287.05 * state.surfaceTemperatureK) / 9.80665 / 1000;
  const pressurePa = state.surfacePressurePa * Math.exp(-state.observerAltitudeKm / scaleHeightKm);
  return ((pressurePa / 101325) * 283) / state.surfaceTemperatureK;
}

export function apparentAltitudeDegrees(
  geometricAltitude: number,
  state: AtmosphereOpticalState,
): number {
  if (!Number.isFinite(geometricAltitude) || Math.abs(geometricAltitude) > 90)
    throw new RangeError('Geometric altitude must be in [-90, 90].');
  return (
    geometricAltitude + Refraction('normal', geometricAltitude) * observerRefractionScale(state)
  );
}
