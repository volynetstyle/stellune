import { DEFAULT_CALIBRATION } from "./projection.ts";

/** Physical vertical display angle; used for sampling scale, not wide sky coverage. */
export function humanVerticalFov(heightCssPixels: number,
  pixelsPerMm = DEFAULT_CALIBRATION.pixelsPerMm, eyeDistanceMm = DEFAULT_CALIBRATION.eyeDistanceMm): number {
  if (!Number.isFinite(heightCssPixels) || heightCssPixels <= 0) throw new RangeError("Viewport height must be positive and finite.");
  if(!Number.isFinite(pixelsPerMm*eyeDistanceMm) || pixelsPerMm<=0 || eyeDistanceMm<=0) throw new RangeError("Display scale and eye distance must be positive and finite.");
  return 2*Math.atan(heightCssPixels/(2*pixelsPerMm*eyeDistanceMm))*180/Math.PI;
}

/** Exact centered angular radius in a rectilinear perspective projection. */
export function angularRadiusPixels(radius: number, verticalFov: number, height: number): number {
  return Math.tan(radius) * height / (2 * Math.tan(verticalFov * Math.PI / 360));
}

/** Center-weighted gaze approximation. σ=5° is an engineering choice, not an eye measurement. */
export function gazeWeightedRadiance(irradiance: number, separation: number): number {
  const sigma = 5 * Math.PI / 180;
  return irradiance * Math.exp(-0.5 * (separation / sigma) ** 2) / (2 * Math.PI * sigma ** 2);
}
