import { spectralDistribution } from '../../radiometry/spectrum.ts';
import type { SpectralDistribution } from '../../radiometry/spectrum.ts';

export const PLANET_RADIUS_KM = 6371;
export const ATMOSPHERE_HEIGHT_KM = 100;
export const ATMOSPHERE_TOP_RADIUS_KM = PLANET_RADIUS_KM + ATMOSPHERE_HEIGHT_KM;

/**
 * Dry, clear-atmosphere baseline. Pressure and temperature are at the sea-level
 * reference surface, not at the observer. Cloud, humidity and water-vapour
 * absorption need separate models and are intentionally not implied here.
 */
export interface AtmosphereOpticalState {
  readonly surfacePressurePa: number;
  readonly surfaceTemperatureK: number;
  readonly aerosolOpticalDepth550: number;
  readonly aerosolAngstromExponent: number;
  readonly aerosolSingleScatteringAlbedo: number | SpectralDistribution<'1'>;
  readonly aerosolAsymmetry: number | SpectralDistribution<'cosine'>;
  readonly aerosolScaleHeightKm: number;
  readonly ozoneDobsonUnits: number;
  readonly observerAltitudeKm: number;
  readonly groundAlbedo: SpectralDistribution<'1'>;
}

export const DEFAULT_ATMOSPHERE_OPTICAL_STATE: AtmosphereOpticalState = Object.freeze({
  surfacePressurePa: 101325,
  surfaceTemperatureK: 288.15,
  aerosolOpticalDepth550: 0.045,
  aerosolAngstromExponent: 1.3,
  aerosolSingleScatteringAlbedo: 0.9,
  aerosolAsymmetry: 0.76,
  aerosolScaleHeightKm: 1.2,
  ozoneDobsonUnits: 300,
  observerAltitudeKm: 0,
  groundAlbedo: spectralDistribution('1', Array<number>(12).fill(0.1)),
});

/** Validates and copies all data so later caller mutations cannot change a LUT. */
export function createAtmosphereOpticalState(
  overrides: Partial<AtmosphereOpticalState> = {},
): AtmosphereOpticalState {
  const state = { ...DEFAULT_ATMOSPHERE_OPTICAL_STATE, ...overrides };
  const { groundAlbedo, aerosolSingleScatteringAlbedo, aerosolAsymmetry, ...numbers } = state;
  const albedo =
    typeof aerosolSingleScatteringAlbedo === 'number'
      ? [aerosolSingleScatteringAlbedo]
      : aerosolSingleScatteringAlbedo.values;
  const asymmetry =
    typeof aerosolAsymmetry === 'number' ? [aerosolAsymmetry] : aerosolAsymmetry.values;
  if (
    !Object.values(numbers).every(Number.isFinite) ||
    state.surfacePressurePa < 0 ||
    state.surfaceTemperatureK <= 0 ||
    state.aerosolOpticalDepth550 < 0 ||
    !albedo.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) ||
    !asymmetry.every((v) => Number.isFinite(v) && Math.abs(v) < 1) ||
    state.aerosolScaleHeightKm <= 0 ||
    state.ozoneDobsonUnits < 0 ||
    state.observerAltitudeKm < 0 ||
    state.observerAltitudeKm > ATMOSPHERE_HEIGHT_KM ||
    groundAlbedo.unit !== '1' ||
    groundAlbedo.values.some((value) => value > 1)
  ) {
    throw new RangeError('Invalid clear-atmosphere optical state.');
  }
  if (
    (typeof aerosolSingleScatteringAlbedo !== 'number' &&
      aerosolSingleScatteringAlbedo.unit !== '1') ||
    (typeof aerosolAsymmetry !== 'number' && aerosolAsymmetry.unit !== 'cosine')
  )
    throw new RangeError('Aerosol spectral fields need explicit dimensionless/phase units.');
  return Object.freeze({
    ...state,
    groundAlbedo: spectralDistribution('1', groundAlbedo.values),
    aerosolSingleScatteringAlbedo:
      typeof aerosolSingleScatteringAlbedo === 'number'
        ? aerosolSingleScatteringAlbedo
        : spectralDistribution('1', albedo),
    aerosolAsymmetry:
      typeof aerosolAsymmetry === 'number'
        ? aerosolAsymmetry
        : spectralDistribution('cosine', asymmetry),
  });
}

export function scatteringStateKey(state: AtmosphereOpticalState): string {
  return JSON.stringify([
    transmittanceStateKey(state),
    state.aerosolSingleScatteringAlbedo,
    state.aerosolAsymmetry,
    state.groundAlbedo.values,
  ]);
}

export interface AerosolOpticalState {
  readonly opticalDepth550: number;
  readonly angstromExponent: number;
  readonly singleScatteringAlbedo: SpectralDistribution<'1'>;
  readonly asymmetry: SpectralDistribution<'cosine'>;
  readonly scaleHeightKm: number;
}

export function aerosolOpticalState(state: AtmosphereOpticalState): AerosolOpticalState {
  const expand = <U extends '1' | 'cosine'>(value: number | SpectralDistribution<U>, unit: U) =>
    typeof value === 'number' ? spectralDistribution(unit, Array<number>(12).fill(value)) : value;
  return {
    opticalDepth550: state.aerosolOpticalDepth550,
    angstromExponent: state.aerosolAngstromExponent,
    singleScatteringAlbedo: expand(state.aerosolSingleScatteringAlbedo, '1'),
    asymmetry: expand(state.aerosolAsymmetry, 'cosine'),
    scaleHeightKm: state.aerosolScaleHeightKm,
  };
}

/** Only extinction dependencies: geometry, phase, SSA and albedo do not change this LUT. */
export function transmittanceStateKey(state: AtmosphereOpticalState): string {
  return JSON.stringify([
    state.surfacePressurePa,
    state.surfaceTemperatureK,
    state.aerosolOpticalDepth550,
    state.aerosolAngstromExponent,
    state.aerosolScaleHeightKm,
    state.ozoneDobsonUnits,
  ]);
}
