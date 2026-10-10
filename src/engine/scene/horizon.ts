import { DEG } from '../../shared/math.ts';

/** One illustrative skyline definition shared by the terrain shader and picking. */
export const HORIZON_COEFFICIENTS_DEG = [0.32, 0.55, 0.32, 0.1] as const;
export const HORIZON_HARMONICS = [5, 13, 39] as const;
export function horizonAltitude(azimuth: number) {
  return (
    (HORIZON_COEFFICIENTS_DEG[0] +
      HORIZON_HARMONICS.reduce(
        (value, frequency, i) =>
          value + HORIZON_COEFFICIENTS_DEG[i + 1]! * Math.sin(azimuth * frequency),
        0,
      )) *
    DEG
  );
}
