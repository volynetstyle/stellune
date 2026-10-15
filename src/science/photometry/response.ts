import photometry from '../../data/sky-photometry.json' with { type: 'json' };
import type { SpectralDistribution } from '../radiometry/spectrum.ts';

/** CIE 1931 XYZ quadrature weights in nm and scotopic weights in lm nm / W. */
export const SPECTRAL_RESPONSE_WEIGHTS = photometry.responseWeights as [
  number,
  number,
  number,
  number,
][];

export interface PhysicalSkySample {
  /** Radiometric CIE integrals, W m^-2 sr^-1. Y * 683 gives cd m^-2. */
  readonly xyz: readonly [number, number, number];
  readonly photopicLuminance: number;
  readonly scotopicLuminance: number;
}

export function spectralSkySample(
  spectrum: SpectralDistribution<'W m^-2 sr^-1 nm^-1'>,
): PhysicalSkySample {
  const sums = [0, 0, 0, 0];
  spectrum.values.forEach((value, i) =>
    SPECTRAL_RESPONSE_WEIGHTS[i]!.forEach((weight, j) => {
      sums[j]! += value * weight;
    }),
  );
  return {
    xyz: [sums[0]!, sums[1]!, sums[2]!],
    photopicLuminance: sums[1]! * 683,
    scotopicLuminance: sums[3]!,
  };
}

export function xyzToLinearRgb([x, y, z]: readonly [number, number, number]): [
  number,
  number,
  number,
] {
  return [
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.969266 * x + 1.8760108 * y + 0.041556 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
  ];
}
