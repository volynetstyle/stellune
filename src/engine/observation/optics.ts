import { ARCSECONDS_PER_RADIAN } from './units.ts';
import { centralPixelsPerRadian, type ProjectionKind } from '../../shared/projection.ts';

export type OpticalMode = 'eye' | 'camera' | 'telescope';
export interface OpticalProfile {
  readonly mode: OpticalMode;
  readonly apertureMeters: number;
  readonly throughput: number;
  readonly aberrationFwhmArcsec: number;
  readonly seeingFwhmArcsec: number;
  readonly moffatBeta: number;
}

/** Illustrative instrument profiles; eye aberration is a simple effective PSF width. */
export const OPTICAL_PROFILES = {
  eye: {
    mode: 'eye',
    apertureMeters: 0.006,
    throughput: 0.8,
    aberrationFwhmArcsec: 60,
    seeingFwhmArcsec: 2,
    moffatBeta: 2.5,
  },
  camera: {
    mode: 'camera',
    apertureMeters: 0.04,
    throughput: 0.8,
    aberrationFwhmArcsec: 4,
    seeingFwhmArcsec: 2,
    moffatBeta: 3,
  },
  telescope: {
    mode: 'telescope',
    apertureMeters: 0.2,
    throughput: 0.75,
    aberrationFwhmArcsec: 0.5,
    seeingFwhmArcsec: 2,
    moffatBeta: 4.765,
  },
} as const satisfies Record<OpticalMode, OpticalProfile>;

export function collectingArea(profile: OpticalProfile): number {
  return Math.PI * (profile.apertureMeters / 2) ** 2 * profile.throughput;
}

/** Effective FWHM: Airy central-lobe width plus aberration/seeing in quadrature (approximation). */
export function psfFwhmArcseconds(profile: OpticalProfile, wavelengthNm = 550): number {
  if (!Number.isFinite(wavelengthNm) || wavelengthNm <= 0 || profile.apertureMeters <= 0) {
    throw new RangeError('Wavelength and aperture must be positive and finite.');
  }
  const diffraction =
    ((1.028 * wavelengthNm * 1e-9) / profile.apertureMeters) * ARCSECONDS_PER_RADIAN;
  return Math.hypot(diffraction, profile.aberrationFwhmArcsec, profile.seeingFwhmArcsec);
}

/** Pixel width at screen center for the selected projection. Minimum width is a sampling choice. */
export function psfFwhmPixels(
  profile: OpticalProfile,
  verticalFovDegrees: number,
  heightPixels: number,
  minimumPixels = 0.85,
  projection: ProjectionKind = 'perspective',
  aspect = 1,
): number {
  if (
    !Number.isFinite(verticalFovDegrees) ||
    verticalFovDegrees <= 0 ||
    verticalFovDegrees >= (projection === 'perspective' ? 180 : 360) ||
    !Number.isFinite(heightPixels) ||
    heightPixels <= 0 ||
    !Number.isFinite(minimumPixels) ||
    minimumPixels < 0
  ) {
    throw new RangeError('Field of view, viewport height, and sampling width are invalid.');
  }
  const fwhmRadians = psfFwhmArcseconds(profile) / ARCSECONDS_PER_RADIAN;
  const pixelsPerRadian = centralPixelsPerRadian(
    (verticalFovDegrees * Math.PI) / 180,
    heightPixels,
    projection,
    aspect,
  );
  return Math.max(minimumPixels, fwhmRadians * pixelsPerRadian);
}

export interface MoffatParameters {
  readonly alpha: number;
  readonly beta: number;
  readonly fwhm: number;
  /** Density normalization in inverse square units (pixels, radians, etc.). */
  readonly normalization: number;
}

/** α is the scale radius; β>1 is required for finite integrated flux. */
export function moffatParameters(fwhm: number, beta = 2.5): MoffatParameters {
  if (!Number.isFinite(fwhm) || fwhm <= 0 || !Number.isFinite(beta) || beta <= 1) {
    throw new RangeError('Moffat FWHM must be positive and β must exceed 1.');
  }
  const alpha = fwhm / (2 * Math.sqrt(2 ** (1 / beta) - 1));
  return {
    alpha,
    beta,
    fwhm,
    normalization: (beta - 1) / (Math.PI * alpha * alpha),
  };
}

/** Continuous two-dimensional PSF, normalized so ∫2πr P(r)dr = 1. */
export function moffatDensity(radius: number, parameters: MoffatParameters): number {
  if (!Number.isFinite(radius) || radius < 0)
    throw new RangeError('PSF radius must be nonnegative and finite.');
  return parameters.normalization * (1 + (radius / parameters.alpha) ** 2) ** -parameters.beta;
}

export function moffatEncircledFlux(radius: number, parameters: MoffatParameters): number {
  if (radius === Infinity) return 1;
  if (!Number.isFinite(radius) || radius < 0)
    throw new RangeError('PSF radius must be nonnegative.');
  return 1 - (1 + (radius / parameters.alpha) ** 2) ** (1 - parameters.beta);
}

/** Circular sprite truncation with conserved total flux. All radii use the same units. */
export function truncatedMoffatDensity(
  radius: number,
  cutoffRadius: number,
  parameters: MoffatParameters,
): number {
  if (!Number.isFinite(cutoffRadius) || cutoffRadius <= 0)
    throw new RangeError('PSF cutoff must be positive and finite.');
  if (radius > cutoffRadius) return 0;
  return moffatDensity(radius, parameters) / moffatEncircledFlux(cutoffRadius, parameters);
}

/** Pixel-integrated finite footprint. Renormalization preserves flux under resize and FWHM changes. */
export function createMoffatKernel(size: number, fwhmPixels: number, beta = 2.5): Float64Array {
  if (!Number.isInteger(size) || size < 1 || size > 1024)
    throw new RangeError('PSF kernel size must be an integer from 1 to 1024.');
  const parameters = moffatParameters(fwhmPixels, beta);
  const kernel = new Float64Array(size * size);
  const center = (size - 1) / 2;
  let sum = 0;
  // 4×4 midpoint quadrature per pixel avoids point sampling a narrow core.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let value = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const radius = Math.hypot(
            x - center - 0.5 + (sx + 0.5) / 4,
            y - center - 0.5 + (sy + 0.5) / 4,
          );
          value += moffatDensity(radius, parameters) / 16;
        }
      }
      kernel[y * size + x] = value;
      sum += value;
    }
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] = kernel[i]! / sum;
  return kernel;
}

/**
 * Effective optical PSF with illustrative eye aberration or telescope support-vane wings.
 * Wings are not a pupil FFT or a calibrated diffraction model. Their finite footprint is
 * normalized independently before mixing, so selecting an instrument preserves input flux.
 */
export function createOpticalPsfKernel(
  size: number,
  fwhmPixels: number,
  beta: number,
  mode: OpticalMode,
): Float64Array {
  const core = createMoffatKernel(size, fwhmPixels, beta);
  const wingFraction = mode === 'eye' ? 0.035 : mode === 'telescope' ? 0.09 : 0;
  if (wingFraction === 0) return core;
  const wings = new Float64Array(core.length);
  const center = (size - 1) / 2;
  const transverseWidth = Math.max(0.35, fwhmPixels * 0.18);
  const longitudinalWidth = fwhmPixels * (mode === 'eye' ? 6 : 9);
  const rayAxes = mode === 'eye' ? 3 : 2;
  let sum = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x - center;
      const py = y - center;
      let value = 0;
      for (let axis = 0; axis < rayAxes; axis++) {
        const angle = (axis * Math.PI) / rayAxes + (mode === 'eye' ? 0.17 : 0);
        const along = px * Math.cos(angle) + py * Math.sin(angle);
        const across = -px * Math.sin(angle) + py * Math.cos(angle);
        value +=
          Math.exp(-0.5 * (across / transverseWidth) ** 2) *
          (1 + (along / longitudinalWidth) ** 2) ** -1.5;
      }
      wings[y * size + x] = value;
      sum += value;
    }
  }
  for (let i = 0; i < core.length; i++) {
    core[i] = (1 - wingFraction) * core[i]! + (wingFraction * wings[i]!) / sum;
  }
  return core;
}
