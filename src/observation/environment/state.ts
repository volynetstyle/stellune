import { createAtmosphereOpticalState } from '../../science/atmosphere/models/state.ts';
import type { AtmosphereOpticalState } from '../../science/atmosphere/models/state.ts';
import { spectralDistribution } from '../../science/radiometry/spectrum.ts';
import type { SpectralDistribution } from '../../science/radiometry/spectrum.ts';
import photometry from '../../data/sky-photometry.json' with { type: 'json' };

export interface NaturalSkyState {
  /** Vertical airglow column radiance before line-of-sight transport. */
  readonly airglow: SpectralDistribution<'W m^-2 sr^-1 nm^-1'>;
  /** External unresolved celestial continuum; excludes resolved catalogue stars. */
  readonly integratedStarlight: SpectralDistribution<'W m^-2 sr^-1 nm^-1'>;
  readonly zodiacal: SpectralDistribution<'W m^-2 sr^-1 nm^-1'>;
}
export interface CloudState {
  /** Uniform vertical optical-depth baseline; directional maps can override it. */
  readonly opticalDepth: number;
}
export interface ObservationEnvironment {
  readonly atmosphere: AtmosphereOpticalState;
  readonly naturalSky: NaturalSkyState;
  readonly clouds: CloudState;
  /** Additive horizon-weighted continuum, W m^-2 sr^-1 nm^-1. */
  readonly lightPollutionRadiance: number;
}

/** Illustrative dark-site components, not an ESO SkyCalc dataset or a forecast. */
export const DEFAULT_NATURAL_SKY: NaturalSkyState = Object.freeze({
  airglow: spectralDistribution('W m^-2 sr^-1 nm^-1', photometry.airglow),
  integratedStarlight: spectralDistribution('W m^-2 sr^-1 nm^-1', photometry.integratedStarlight),
  zodiacal: spectralDistribution('W m^-2 sr^-1 nm^-1', photometry.zodiacal),
});

export function createObservationEnvironment(
  overrides: Partial<ObservationEnvironment> = {},
): ObservationEnvironment {
  const natural = overrides.naturalSky ?? DEFAULT_NATURAL_SKY;
  const clouds = overrides.clouds ?? { opticalDepth: 0 };
  const pollution = overrides.lightPollutionRadiance ?? 0;
  if (![clouds.opticalDepth, pollution].every((value) => Number.isFinite(value) && value >= 0))
    throw new RangeError('Cloud optical depth and pollution must be nonnegative.');
  const copy = (spectrum: SpectralDistribution<'W m^-2 sr^-1 nm^-1'>) => {
    if (spectrum.unit !== 'W m^-2 sr^-1 nm^-1')
      throw new RangeError('Night components need spectral radiance units.');
    return spectralDistribution(spectrum.unit, spectrum.values);
  };
  return Object.freeze({
    atmosphere: createAtmosphereOpticalState(overrides.atmosphere),
    naturalSky: Object.freeze({
      airglow: copy(natural.airglow),
      integratedStarlight: copy(natural.integratedStarlight),
      zodiacal: copy(natural.zodiacal),
    }),
    clouds: Object.freeze({ ...clouds }),
    lightPollutionRadiance: pollution,
  });
}
