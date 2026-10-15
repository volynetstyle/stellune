import { createAtmosphereOpticalState, type AtmosphereOpticalState } from './models/state.ts';

/** Input adapter for already acquired CAMS/ERA5 or measured composition; no hidden weather defaults. */
export function atmosphereFromMeteorology(
  input: {
    surfacePressurePa: number;
    surfaceTemperatureK: number;
    aerosolOpticalDepth550: number;
    aerosolOpticalDepth469: number;
    aerosolOpticalDepth670: number;
    totalOzoneKgM2: number;
  },
  baseline: AtmosphereOpticalState = createAtmosphereOpticalState(),
): AtmosphereOpticalState {
  if (
    !Object.values(input).every(Number.isFinite) ||
    input.aerosolOpticalDepth469 <= 0 ||
    input.aerosolOpticalDepth670 <= 0 ||
    input.totalOzoneKgM2 < 0
  )
    throw new RangeError('Invalid meteorological composition.');
  const angstrom =
    -Math.log(input.aerosolOpticalDepth469 / input.aerosolOpticalDepth670) / Math.log(469 / 670);
  // 1 DU = 2.687e20 molecules/m²; molar mass O3 = 0.0479982 kg/mol.
  const ozoneDobsonUnits = input.totalOzoneKgM2 / ((2.687e20 * 0.0479982) / 6.02214076e23);
  return createAtmosphereOpticalState({
    ...baseline,
    surfacePressurePa: input.surfacePressurePa,
    surfaceTemperatureK: input.surfaceTemperatureK,
    aerosolOpticalDepth550: input.aerosolOpticalDepth550,
    aerosolAngstromExponent: angstrom,
    ozoneDobsonUnits,
  });
}
