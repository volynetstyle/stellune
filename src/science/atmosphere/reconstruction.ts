import { createAtmosphereOpticalState } from './models/state.ts';
import type { AtmosphereOpticalState } from './models/state.ts';
import type { AtmosphericObservation } from '../../data/schemas/atmosphere.ts';

export interface ReconstructedAtmosphere {
  readonly state: AtmosphereOpticalState;
  readonly observation: AtmosphericObservation;
  readonly assumptions: readonly string[];
}

/** Reconstructs a normalized optical state without letting provider field names reach physics. */
export function reconstructOpticalAtmosphere(
  observation: AtmosphericObservation,
  observerAltitudeKm: number,
  baseline: AtmosphereOpticalState = createAtmosphereOpticalState(),
): ReconstructedAtmosphere {
  const assumptions: string[] = ['Dry isothermal molecular profile; fixed dry-air composition.'];
  const temperature = observation.surfaceTemperatureK ?? baseline.surfaceTemperatureK;
  if (observation.surfaceTemperatureK === undefined)
    assumptions.push('Surface temperature comes from the baseline.');
  let pressure = baseline.surfacePressurePa;
  if (observation.surfacePressurePa === undefined)
    assumptions.push('Reference surface pressure comes from the baseline.');
  else {
    const scaleHeightKm = (287.05 * temperature) / 9.80665 / 1000;
    pressure =
      observation.surfacePressurePa *
      Math.exp(observation.provenance.location.surfaceAltitudeMeters / 1000 / scaleHeightKm);
    assumptions.push(
      'Observed surface pressure extrapolated to sea level with the isothermal profile.',
    );
  }
  const bands = observation.aerosolOpticalDepth ?? [];
  if (
    bands.some(
      (band) =>
        !Number.isFinite(band.wavelengthNm) ||
        band.wavelengthNm <= 0 ||
        !Number.isFinite(band.value) ||
        band.value < 0,
    ) ||
    new Set(bands.map((band) => band.wavelengthNm)).size !== bands.length
  )
    throw new RangeError('Observed AOD bands must be distinct, finite and nonnegative.');
  let aerosolOpticalDepth550 = baseline.aerosolOpticalDepth550;
  let exponent = baseline.aerosolAngstromExponent;
  const positive = bands.filter((band) => band.value > 0);
  if (bands.length === 0) assumptions.push('AOD and Angstrom exponent come from the baseline.');
  else if (positive.length === 0) aerosolOpticalDepth550 = 0;
  else {
    if (positive.length >= 2) {
      const xs = positive.map((band) => Math.log(band.wavelengthNm / 550));
      const ys = positive.map((band) => Math.log(band.value));
      const meanX = xs.reduce((a, b) => a + b) / xs.length,
        meanY = ys.reduce((a, b) => a + b) / ys.length;
      const variance = xs.reduce((sum, x) => sum + (x - meanX) ** 2, 0);
      if (variance === 0) throw new RangeError('AOD bands must have distinct wavelengths.');
      exponent = -xs.reduce((sum, x, i) => sum + (x - meanX) * (ys[i]! - meanY), 0) / variance;
      aerosolOpticalDepth550 = Math.exp(meanY + exponent * meanX);
      assumptions.push('AOD reconstructed with a log-linear Angstrom fit to all positive bands.');
    } else {
      const band = positive[0]!;
      aerosolOpticalDepth550 = band.value * (band.wavelengthNm / 550) ** exponent;
      assumptions.push('Single-band AOD uses the baseline Angstrom exponent.');
    }
    const exact550 = bands.find((band) => band.wavelengthNm === 550);
    if (exact550) aerosolOpticalDepth550 = exact550.value;
  }
  const ozoneDobsonUnits =
    observation.ozoneColumnMoleculesM2 === undefined
      ? baseline.ozoneDobsonUnits
      : observation.ozoneColumnMoleculesM2 / 2.687e20;
  if (bands.length > 0 && observation.provenance.location.surfaceAltitudeMeters !== 0) {
    const H = baseline.aerosolScaleHeightKm;
    const z = observation.provenance.location.surfaceAltitudeMeters / 1000;
    if (z >= 100)
      throw new RangeError('AOD reference surface must lie below the model atmosphere top.');
    aerosolOpticalDepth550 *= -Math.expm1(-100 / H) / (Math.exp(-z / H) - Math.exp(-100 / H));
    assumptions.push(
      'Observed AOD column extrapolated to sea level with the baseline aerosol scale height.',
    );
  }
  if (observation.ozoneColumnMoleculesM2 === undefined)
    assumptions.push('Ozone column comes from the baseline.');
  assumptions.push(
    'Aerosol SSA, asymmetry, scale height and ground albedo come from the baseline.',
  );
  if (
    observation.relativeHumidityFraction !== undefined ||
    observation.precipitableWaterKgM2 !== undefined
  )
    assumptions.push(
      'Humidity and precipitable water are retained as observations; wet-aerosol growth and water absorption are not modeled.',
    );
  return Object.freeze({
    state: createAtmosphereOpticalState({
      ...baseline,
      surfacePressurePa: pressure,
      surfaceTemperatureK: temperature,
      aerosolOpticalDepth550,
      aerosolAngstromExponent: exponent,
      ozoneDobsonUnits,
      observerAltitudeKm,
    }),
    observation,
    assumptions: Object.freeze(assumptions),
  });
}
