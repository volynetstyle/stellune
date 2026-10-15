import { createAtmosphereOpticalState, ATMOSPHERE_HEIGHT_KM } from './state.ts';
import type { AtmosphereOpticalState } from './state.ts';
import { sampleSpectrum } from '../../radiometry/spectrum.ts';

const BOLTZMANN_J_K = 1.380649e-23;
const STANDARD_NUMBER_DENSITY_M3 = 2.546899e25;
export const DOBSON_MOLECULES_M2 = 2.687e20;
export const OZONE_PROFILE_INTEGRAL_KM = 15;

/**
 * Bremen 233 K ozone cross sections, m²/molecule, 10 nm bins starting at 360 nm.
 * Data provenance and bin convention: docs/spectral-atmosphere.md.
 */
const OZONE_CROSS_SECTION_M2 = [
  1.18e-27, 2.182e-28, 2.818e-28, 6.636e-28, 1.527e-27, 2.763e-27, 5.52e-27, 8.451e-27, 1.582e-26,
  2.316e-26, 3.669e-26, 4.924e-26, 7.752e-26, 9.016e-26, 1.48e-25, 1.602e-25, 2.139e-25, 2.755e-25,
  3.091e-25, 3.5e-25, 4.266e-25, 4.672e-25, 4.398e-25, 4.701e-25, 5.019e-25, 4.305e-25, 3.74e-25,
  3.215e-25, 2.662e-25, 2.238e-25, 1.852e-25, 1.473e-25, 1.209e-25, 9.423e-26, 7.455e-26, 6.566e-26,
  5.105e-26, 4.15e-26, 4.228e-26, 3.237e-26, 2.451e-26, 2.801e-26, 2.534e-26, 1.624e-26, 1.465e-26,
  2.078e-26, 1.383e-26, 7.105e-27,
] as const;

function validateWavelength(wavelengthNm: number) {
  if (!Number.isFinite(wavelengthNm) || wavelengthNm < 380 || wavelengthNm > 780) {
    throw new RangeError('The optical model supports wavelengths from 380 to 780 nm.');
  }
}

/** Dry-air refractivity and wavelength-dependent King factor (Bodhaine et al. 1999). */
export function rayleighCrossSectionM2(wavelengthNm: number): number {
  validateWavelength(wavelengthNm);
  const inverseMicronsSquared = (1000 / wavelengthNm) ** 2;
  const refractivity =
    1e-8 *
    (8060.51 +
      2480990 / (132.274 - inverseMicronsSquared) +
      17455.7 / (39.32957 - inverseMicronsSquared));
  const nSquared = (1 + refractivity) ** 2;
  const kingNitrogen = 1.034 + 3.17e-4 * inverseMicronsSquared;
  const kingOxygen =
    1.096 + 1.385e-3 * inverseMicronsSquared + 1.448e-4 * inverseMicronsSquared ** 2;
  const king =
    (0.78084 * kingNitrogen + 0.20946 * kingOxygen + 0.00934 + 0.00036 * 1.15) /
    (0.78084 + 0.20946 + 0.00934 + 0.00036);
  return (
    ((24 * Math.PI ** 3) / ((wavelengthNm * 1e-9) ** 4 * STANDARD_NUMBER_DENSITY_M3 ** 2)) *
    ((nSquared - 1) / (nSquared + 2)) ** 2 *
    king
  );
}

export function ozoneCrossSectionM2(wavelengthNm: number): number {
  validateWavelength(wavelengthNm);
  const position = (wavelengthNm - 360) / 10;
  const index = Math.floor(position);
  const fraction = position - index;
  return (
    OZONE_CROSS_SECTION_M2[index]! * (1 - fraction) + OZONE_CROSS_SECTION_M2[index + 1]! * fraction
  );
}

export interface OpticalCoefficients {
  readonly singleScatteringAlbedo: number;
  readonly asymmetry: number;
  /** Sea-level Rayleigh scattering = extinction, km^-1. */
  readonly rayleighKmInverse: number;
  /** Sea-level aerosol extinction (scattering + absorption), km^-1. */
  readonly aerosolKmInverse: number;
  /** Ozone absorption at the profile peak, km^-1. */
  readonly ozoneKmInverse: number;
}

export interface CompiledOpticalAtmosphere {
  readonly state: AtmosphereOpticalState;
  readonly molecularScaleHeightKm: number;
  readonly coefficients: (wavelengthNm: number) => OpticalCoefficients;
}

export function compileOpticalAtmosphere(state: AtmosphereOpticalState): CompiledOpticalAtmosphere {
  const snapshot = createAtmosphereOpticalState(state);
  const numberDensityM3 =
    snapshot.surfacePressurePa / (BOLTZMANN_J_K * snapshot.surfaceTemperatureK);
  // Isothermal hydrostatic dry air: R_specific T / g. Molecular column scales with P.
  const molecularScaleHeightKm = (287.05 * snapshot.surfaceTemperatureK) / 9.80665 / 1000;
  const aerosolIntegralKm =
    snapshot.aerosolScaleHeightKm *
    -Math.expm1(-ATMOSPHERE_HEIGHT_KM / snapshot.aerosolScaleHeightKm);
  return {
    state: snapshot,
    molecularScaleHeightKm,
    coefficients(wavelengthNm) {
      return {
        singleScatteringAlbedo:
          typeof snapshot.aerosolSingleScatteringAlbedo === 'number'
            ? snapshot.aerosolSingleScatteringAlbedo
            : sampleSpectrum(snapshot.aerosolSingleScatteringAlbedo, wavelengthNm),
        asymmetry:
          typeof snapshot.aerosolAsymmetry === 'number'
            ? snapshot.aerosolAsymmetry
            : sampleSpectrum(snapshot.aerosolAsymmetry, wavelengthNm),
        rayleighKmInverse: rayleighCrossSectionM2(wavelengthNm) * numberDensityM3 * 1000,
        aerosolKmInverse:
          (snapshot.aerosolOpticalDepth550 *
            (wavelengthNm / 550) ** -snapshot.aerosolAngstromExponent) /
          aerosolIntegralKm,
        ozoneKmInverse:
          (snapshot.ozoneDobsonUnits * DOBSON_MOLECULES_M2 * ozoneCrossSectionM2(wavelengthNm)) /
          OZONE_PROFILE_INTEGRAL_KM,
      };
    },
  };
}

/** Dimensionless densities; the ozone triangle integrates to exactly 15 km. */
export function opticalDensities(atmosphere: CompiledOpticalAtmosphere, altitudeKm: number) {
  if (!Number.isFinite(altitudeKm) || altitudeKm < 0 || altitudeKm > ATMOSPHERE_HEIGHT_KM) {
    throw new RangeError('Optical density altitude must be inside the atmosphere.');
  }
  return {
    rayleigh: Math.exp(-altitudeKm / atmosphere.molecularScaleHeightKm),
    aerosol: Math.exp(-altitudeKm / atmosphere.state.aerosolScaleHeightKm),
    ozone: Math.max(0, 1 - Math.abs(altitudeKm - 25) / 15),
  };
}

/** Local extinction/scattering/absorption, km^-1, with no display conversion. */
export function opticalProperties(
  atmosphere: CompiledOpticalAtmosphere,
  wavelengthNm: number,
  altitudeKm: number,
) {
  const beta = atmosphere.coefficients(wavelengthNm);
  const density = opticalDensities(atmosphere, altitudeKm);
  const rayleigh = beta.rayleighKmInverse * density.rayleigh;
  const aerosol = beta.aerosolKmInverse * density.aerosol;
  const ozone = beta.ozoneKmInverse * density.ozone;
  const scattering = rayleigh + aerosol * beta.singleScatteringAlbedo;
  const absorption = ozone + aerosol * (1 - beta.singleScatteringAlbedo);
  return { extinction: scattering + absorption, scattering, absorption };
}
