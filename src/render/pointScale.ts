// The unit of the points target (stars and planets, src/render/shaders/points.wgsl). The target is rgba16float and
// holds XYZV radiance × exposure × s. The radiance of a point source grows as 1/(pixel solid angle) until seeing
// resolves it, and a planet's disc is as bright per steradian as its surface at every zoom: a narrow field at a dark
// sky's exposure goes past half-float's 65504 (Sirius at 1° on 400 px; Venus's disc at any zoom). s keeps the brightest
// radiance this frame can hold at POINTS_PEAK or below, and every reader divides it out again (common.wgsl
// pointsScale: points.wgsl writes, display.wgsl and adapt.wgsl read, Renderer.readScene for checks), so it changes the
// representation only. s = 1 unless the frame needs it.

import type { Vec3 } from '../astro/vec.ts';

/** The largest value s lets a texel of the points target reach: half of half-float's largest. As in common.wgsl. */
export const POINTS_PEAK = 32768;
/** Illuminance (lux) of a V = 0 source: 683 lm/W × Σ ȳ (nm) × 3.631e-11 W m⁻² nm⁻¹ (points.wgsl V0_LUX). */
const V0_LUX = 683 * 106.8564 * 3.631e-11;
/** Sirius, the brightest point of the star survey. */
const BRIGHTEST_STAR_V = -1.46;
/** Peak of the Moffat β = 3 profile of unit flux and unit FWHM: 8 (2^⅓ − 1) / π. */
const MOFFAT_PEAK = (8 * (2 ** (1 / 3) - 1)) / Math.PI;
/**
 * From photopic Y to the largest channel of XYZV: Z or scotopic V′ of a hot star stay below 4 Y; the scintillation
 * factor 1 + σ stays below 1.45 (points.wgsl).
 */
const CHANNELS = 4 * 1.45;

export interface PointSource {
  direction: Vec3;
  angularRadius: number;
  magnitude: number;
  phaseAngle: number;
}

/**
 * An upper bound on the largest channel of the radiance (cd/m²) that points.wgsl draws this frame: the brightest
 * star as a point at the smallest seeing (the zenith's), and each planet in view as a point or, once it covers
 * pixels, as its sunlit disc (the shader's Lambert weight at its own phase).
 */
export function pointRadianceBound(pixelAngle: number, seeingArcsec: number, planets: readonly PointSource[], inView: (p: PointSource) => boolean) {
  const lux = (v: number) => V0_LUX * 10 ** (-0.4 * v);
  const fwhm = Math.max(1.6 * pixelAngle, seeingArcsec / 206265);
  const point = (flux: number) => (MOFFAT_PEAK * flux) / (fwhm * fwhm);
  let bound = point(lux(BRIGHTEST_STAR_V));
  for (const p of planets) {
    if (!inView(p)) continue;
    const flux = lux(p.magnitude);
    bound = Math.max(bound, point(flux));
    const r = p.angularRadius / pixelAngle;
    if (r < 0.5) continue;
    const g = p.phaseAngle;
    const integral = (2 / 3) * ((Math.PI - g) * Math.cos(g) + Math.sin(g));
    bound = Math.max(bound, flux / (Math.max(integral * Math.max(r, 0.7) ** 2, 1e-6) * pixelAngle * pixelAngle));
  }
  return bound * CHANNELS;
}

/** s for a frame's exposure and radiance bound, as common.wgsl pointsScale. */
export const pointsScale = (exposure: number, radiance: number) => Math.min(1, POINTS_PEAK / Math.max(exposure * radiance, 1e-30));
