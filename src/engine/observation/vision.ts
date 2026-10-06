/** CIE MES2 fixed-point adaptation. Luminances are photopic/scotopic cd m^-2. */
export function mesopicAdaptation(photopic: number, scotopic: number): number {
  if (![photopic, scotopic].every((value) => Number.isFinite(value) && value >= 0))
    throw new RangeError('Adaptation luminances must be nonnegative.');
  let m = 0.5;
  for (let i = 0; i < 32; i++) {
    const luminance = (m * photopic + (1 - m) * scotopic * 0.402) / (m + (1 - m) * 0.402);
    const next = Math.max(0, Math.min(1, 0.767 + 0.3334 * Math.log10(Math.max(luminance, 1e-12))));
    if (Math.abs(next - m) < 1e-7) return next;
    m = next;
  }
  return m;
}

export interface VisibilityResult {
  readonly visible: boolean;
  readonly thresholdRatio: number;
  readonly limitingMagnitude: number;
}

/**
 * Point-source threshold from Crumey (2014), eq.34, fitted to Blackwell's data.
 * SI background and threshold units, rather than a mixed footcandle convention.
 */
export function pointThresholdIlluminanceLux(backgroundCdM2: number): number {
  if (!Number.isFinite(backgroundCdM2) || backgroundCdM2 < 0)
    throw new RangeError('Threshold background must be nonnegative.');
  const b = Math.max(1e-5, backgroundCdM2);
  const root = Math.sqrt(b),
    quarter = Math.sqrt(root);
  return (
    (Math.sqrt(Math.max(0, 5.949e-8 * root - 2.389e-7 * root * quarter + 2.459e-7 * b)) +
      4.12e-4 * quarter -
      4.225e-4 * root) **
    2
  );
}

/**
 * Relative threshold with the observer's dark-sky limit calibrated at 0.0002 cd/m².
 * The unknown observer field factor cancels in the ratio of illuminance thresholds.
 * No probability is claimed without field calibration.
 */
export function visibilityThresholdMagnitude(backgroundCdM2: number, darkSkyLimit = 6.5): number {
  if (!Number.isFinite(backgroundCdM2) || backgroundCdM2 < 0 || !Number.isFinite(darkSkyLimit))
    throw new RangeError('Invalid visibility background.');
  const ratio = pointThresholdIlluminanceLux(backgroundCdM2) / pointThresholdIlluminanceLux(0.0002);
  const magnitude = darkSkyLimit - 2.5 * Math.log10(ratio);
  return Math.min(darkSkyLimit, magnitude);
}

export function pointSourceVisibility(
  magnitude: number,
  transmission: number,
  backgroundCdM2: number,
  darkSkyLimit = 6.5,
): VisibilityResult {
  if (
    !Number.isFinite(magnitude) ||
    !Number.isFinite(transmission) ||
    transmission < 0 ||
    transmission > 1
  )
    throw new RangeError('Invalid point source.');
  const limitingMagnitude = visibilityThresholdMagnitude(backgroundCdM2, darkSkyLimit);
  const observedMagnitude =
    transmission === 0 ? Infinity : magnitude - 2.5 * Math.log10(transmission);
  const thresholdRatio = 10 ** (0.4 * (limitingMagnitude - observedMagnitude));
  return { visible: thresholdRatio >= 1, thresholdRatio, limitingMagnitude };
}
