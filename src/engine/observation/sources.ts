import { planckSpectralRadiance } from './radiometry.ts';
import { spectralDistribution, SPECTRAL_WAVELENGTHS_NM } from './spectrum.ts';
import type { SpectralDistribution } from './spectrum.ts';
import type { Vec3 } from './units.ts';

export interface DirectionalRadiantSource {
  readonly direction: Vec3;
  readonly angularRadius: number;
  readonly spectralIrradiance: SpectralDistribution<'W m^-2 nm^-1'>;
  /** Celestial occultation only; Earth shadow is evaluated by atmospheric transport. */
  readonly occultation: number;
}

// ASTM G-173 ETR 10-nm bin means, from the Bruneton reference dataset. Not TSIS-1.
const SOLAR_ETR = [
  1.01249, 1.73054, 1.91198, 2.02212, 1.91686, 1.8931, 1.8341, 1.78158, 1.68194, 1.55622, 1.34188,
  1.18737,
];

export function solarSpectrum(distanceAu: number): SpectralDistribution<'W m^-2 nm^-1'> {
  if (!Number.isFinite(distanceAu) || distanceAu <= 0)
    throw new RangeError('Solar distance must be positive.');
  return spectralDistribution(
    'W m^-2 nm^-1',
    SOLAR_ETR.map((value) => value / distanceAu ** 2),
  );
}

/**
 * Baseline diffuse lunar reflector: wavelength-dependent albedo, Lambert phase
 * and a smooth opposition surge. A calibrated ROLO spectrum can replace this
 * source without changing transport. This approximation is not a ROLO fit.
 */
export function lunarSpectrum(
  sunDistanceAu: number,
  moonDistanceKm: number,
  phaseAngleRadians: number,
) {
  if (
    !Number.isFinite(moonDistanceKm) ||
    moonDistanceKm <= 1737.4 ||
    !Number.isFinite(phaseAngleRadians) ||
    phaseAngleRadians < 0 ||
    phaseAngleRadians > Math.PI
  )
    throw new RangeError('Invalid lunar source geometry.');
  const solar = solarSpectrum(sunDistanceAu);
  const phase =
    (Math.sin(phaseAngleRadians) + (Math.PI - phaseAngleRadians) * Math.cos(phaseAngleRadians)) /
    Math.PI;
  const opposition = 1 + 0.35 * Math.exp(-phaseAngleRadians / 0.08);
  return spectralDistribution(
    'W m^-2 nm^-1',
    solar.values.map(
      (value, i) =>
        value *
        0.12 *
        (SPECTRAL_WAVELENGTHS_NM[i]! / 550) ** 0.6 *
        (2 / 3) *
        phase *
        opposition *
        (1737.4 / moonDistanceKm) ** 2,
    ),
  );
}

/** Approximate stellar spectrum, normalized by a supplied band response integral. */
export function stellarSpectrum(
  temperatureK: number,
  bandIrradiance: number,
  bandWeightsNm: readonly number[],
) {
  if (
    !Number.isFinite(bandIrradiance) ||
    bandIrradiance < 0 ||
    bandWeightsNm.length !== 12 ||
    !bandWeightsNm.every((w) => Number.isFinite(w) && w >= 0)
  )
    throw new RangeError('Invalid stellar band normalization.');
  const values = SPECTRAL_WAVELENGTHS_NM.map((wavelength) =>
    planckSpectralRadiance(wavelength, temperatureK),
  );
  const integral = values.reduce((sum, value, i) => sum + value * bandWeightsNm[i]!, 0);
  if (!(integral > 0)) throw new RangeError('The stellar response integral must be positive.');
  return spectralDistribution(
    'W m^-2 nm^-1',
    values.map((value) => (value * bandIrradiance) / integral),
  );
}
