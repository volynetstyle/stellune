import type { LinearRgb } from "./radiometry.ts";

export interface AtmosphereProfile {
  readonly rayleighOpticalDepth550: number;
  readonly aerosolOpticalDepth550: number;
  readonly angstromExponent: number;
  readonly greyOpticalDepth: number;
  readonly pressureRatio: number;
}

/** Illustrative clear/urban conditions, not weather observations. */
export const ATMOSPHERE_PROFILES = {
  clear: {
    rayleighOpticalDepth550: 0.097,
    aerosolOpticalDepth550: 0.045,
    angstromExponent: 1.3,
    greyOpticalDepth: 0.008,
    pressureRatio: 1,
  },
  urban: {
    rayleighOpticalDepth550: 0.097,
    aerosolOpticalDepth550: 0.2,
    angstromExponent: 1.3,
    greyOpticalDepth: 0.02,
    pressureRatio: 1,
  },
  space: {
    rayleighOpticalDepth550: 0,
    aerosolOpticalDepth550: 0,
    angstromExponent: 1.3,
    greyOpticalDepth: 0,
    pressureRatio: 0,
  },
} as const satisfies Record<string, AtmosphereProfile>;

/** Kasten–Young (1989); input is apparent altitude, in degrees. Below-horizon rays are blocked. */
export function kastenYoungAirmass(apparentAltitudeDegrees: number): number {
  if (
    !Number.isFinite(apparentAltitudeDegrees) ||
    apparentAltitudeDegrees > 90
  ) {
    throw new RangeError(
      "Apparent altitude must be finite and no greater than 90°.",
    );
  }
  if (apparentAltitudeDegrees < 0) return Infinity;
  return (
    1 /
    (Math.sin((apparentAltitudeDegrees * Math.PI) / 180) +
      0.50572 * (apparentAltitudeDegrees + 6.07995) ** -1.6364)
  );
}

/** Beer–Lambert extinction: approximate λ⁻⁴ Rayleigh, Ångström aerosol, grey absorption. */
export function atmosphericTransmission(
  apparentAltitudeDegrees: number,
  wavelengthNm: number,
  profile: AtmosphereProfile = ATMOSPHERE_PROFILES.clear,
): number {
  if (!Number.isFinite(wavelengthNm) || wavelengthNm <= 0)
    throw new RangeError("Wavelength must be positive and finite.");
  if (
    !Object.values(profile).every(Number.isFinite) ||
    profile.rayleighOpticalDepth550 < 0 ||
    profile.aerosolOpticalDepth550 < 0 ||
    profile.greyOpticalDepth < 0 ||
    profile.pressureRatio < 0
  ) {
    throw new RangeError(
      "Atmosphere optical depths and pressure must be nonnegative and finite.",
    );
  }
  const airmass = kastenYoungAirmass(apparentAltitudeDegrees);
  if (!Number.isFinite(airmass)) return 0;
  const ratio = 550 / wavelengthNm;
  const opticalDepth =
    profile.rayleighOpticalDepth550 * profile.pressureRatio * ratio ** 4 +
    profile.aerosolOpticalDepth550 * ratio ** profile.angstromExponent +
    profile.greyOpticalDepth;
  return Math.exp(-airmass * opticalDepth);
}

/** Three representative wavelengths for an RGB preview, not bandpass integration. */
export function atmosphericRgbTransmission(
  apparentAltitudeDegrees: number,
  profile: AtmosphereProfile = ATMOSPHERE_PROFILES.clear,
): LinearRgb {
  return [
    atmosphericTransmission(apparentAltitudeDegrees, 620, profile),
    atmosphericTransmission(apparentAltitudeDegrees, 550, profile),
    atmosphericTransmission(apparentAltitudeDegrees, 450, profile),
  ];
}

/** Isothermal barometric approximation; aerosols do not scale with molecular pressure. */
export function atmosphereAtElevation(
  profile: AtmosphereProfile,
  elevationMeters: number,
): AtmosphereProfile {
  if (!Number.isFinite(elevationMeters))
    throw new RangeError("Elevation must be finite.");
  return {
    ...profile,
    pressureRatio: profile.pressureRatio * Math.exp(-elevationMeters / 8434),
  };
}
