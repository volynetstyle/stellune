import {
  ATMOSPHERE_PROFILES,
  atmosphereAtElevation,
  type AtmosphereProfile,
} from './atmosphere.ts';

/** Clear standard atmosphere. No meteorological input or time-varying layers. */
export function clearSkyOpticalDepth(elevationM: number): [number, number, number] {
  const profile = atmosphereAtElevation(ATMOSPHERE_PROFILES.clear, elevationM);
  return [620, 550, 450].map((wavelength) => opticalDepth(profile, wavelength)) as [
    number,
    number,
    number,
  ];
}

function opticalDepth(profile: AtmosphereProfile, wavelength: number): number {
  const ratio = 550 / wavelength;
  return (
    profile.rayleighOpticalDepth550 * profile.pressureRatio * ratio ** 4 +
    profile.aerosolOpticalDepth550 * ratio ** profile.angstromExponent +
    profile.greyOpticalDepth
  );
}

/** Preetham/Perez daylight colour fit; held at the horizon during twilight.
 * All source-only polynomials and normalizers are evaluated once on the CPU. */
export function daylightChromaticity(sunY: number, turbidity = 2) {
  const mu = Math.max(0, Math.min(1, sunY));
  const theta = Math.acos(mu),
    s2 = theta * theta,
    s3 = s2 * theta,
    t = turbidity;
  const zenith = [
    (0.00166 * s3 - 0.00375 * s2 + 0.00209 * theta) * t * t +
      (-0.02903 * s3 + 0.06377 * s2 - 0.03202 * theta + 0.00394) * t +
      0.11693 * s3 -
      0.21196 * s2 +
      0.06052 * theta +
      0.25886,
    (0.00275 * s3 - 0.0061 * s2 + 0.00317 * theta) * t * t +
      (-0.04214 * s3 + 0.0897 * s2 - 0.04153 * theta + 0.00516) * t +
      0.15346 * s3 -
      0.26756 * s2 +
      0.0667 * theta +
      0.26688,
  ];
  const x: [number, number, number, number] = [
    -0.01925 * t - 0.25922,
    -0.06651 * t + 0.00081,
    -0.00041 * t + 0.21247,
    -0.06409 * t - 0.89887,
  ];
  const y: [number, number, number, number] = [
    -0.01669 * t - 0.26078,
    -0.09495 * t + 0.00921,
    -0.00792 * t + 0.21023,
    -0.04405 * t - 1.65369,
  ];
  const ex = -0.00325 * t + 0.04517,
    ey = -0.01092 * t + 0.05291;
  const denominator = (p: typeof x, e: number) =>
    (1 + p[0] * Math.exp(p[1])) * (1 + p[2] * Math.exp(p[3] * theta) + e * mu * mu);
  return {
    x,
    y,
    e: [ex, ey],
    scale: [zenith[0]! / denominator(x, ex), zenith[1]! / denominator(y, ey)],
  };
}
