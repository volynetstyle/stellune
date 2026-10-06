/** Visible spectral samples, in nm. These are wavelengths, never RGB channels. */
export const SPECTRAL_WAVELENGTHS_NM = Object.freeze([
  380, 410, 440, 470, 500, 530, 560, 590, 620, 660, 720, 780,
] as const);

/** Trapezoidal quadrature on [380, 780] nm, including half-weight endpoints. */
export const SPECTRAL_WEIGHTS_NM: readonly number[] = Object.freeze(
  SPECTRAL_WAVELENGTHS_NM.map((wavelength, i, grid) =>
    i === 0
      ? (grid[1]! - wavelength) / 2
      : i === grid.length - 1
        ? (wavelength - grid[i - 1]!) / 2
        : (grid[i + 1]! - grid[i - 1]!) / 2,
  ),
);

export type SpectralUnit = '1' | 'cosine' | 'W m^-2 nm^-1' | 'W m^-2 sr^-1 nm^-1' | 'km^-1';

/** A distribution on SPECTRAL_WAVELENGTHS_NM, with explicit physical units. */
export interface SpectralDistribution<U extends SpectralUnit = SpectralUnit> {
  readonly unit: U;
  readonly values: readonly number[];
}

export function spectralDistribution<U extends SpectralUnit>(
  unit: U,
  values: readonly number[],
): SpectralDistribution<U> {
  if (values.length !== SPECTRAL_WAVELENGTHS_NM.length) {
    throw new RangeError('A spectrum requires 12 finite, nonnegative samples.');
  }
  for (let i = 0; i < values.length; i++) {
    const value = values[i]!;
    if (!Number.isFinite(value) || (unit === 'cosine' ? value < -1 || value > 1 : value < 0))
      throw new RangeError('A spectrum requires 12 finite, nonnegative samples.');
  }
  return Object.freeze({ unit, values: Object.freeze([...values]) });
}

/** Piecewise-linear sampling on the canonical visible wavelength grid. */
export function sampleSpectrum(spectrum: SpectralDistribution, wavelengthNm: number): number {
  if (!Number.isFinite(wavelengthNm) || wavelengthNm < 380 || wavelengthNm > 780)
    throw new RangeError('Spectral sampling requires a wavelength in [380, 780] nm.');
  const upper = SPECTRAL_WAVELENGTHS_NM.findIndex((wavelength) => wavelength >= wavelengthNm);
  const index = Math.max(0, upper - 1);
  const next = Math.min(11, index + 1);
  const fraction =
    (wavelengthNm - SPECTRAL_WAVELENGTHS_NM[index]!) /
    (SPECTRAL_WAVELENGTHS_NM[next]! - SPECTRAL_WAVELENGTHS_NM[index]!);
  return spectrum.values[index]! * (1 - fraction) + spectrum.values[next]! * fraction;
}

/** Integrates a per-nm distribution; the result has the corresponding band-integrated unit. */
export function integrateSpectrum(
  spectrum: SpectralDistribution<'W m^-2 nm^-1' | 'W m^-2 sr^-1 nm^-1'>,
): number {
  const validated = spectralDistribution(spectrum.unit, spectrum.values);
  return validated.values.reduce((sum, value, i) => sum + value * SPECTRAL_WEIGHTS_NM[i]!, 0);
}
