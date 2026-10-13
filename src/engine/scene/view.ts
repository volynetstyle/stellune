/** Angular camera limits in degrees; the lower limit resolves even the outer planets. */
export const MIN_FOV = 0.0001;
export const MAX_FOV = 100;

/** Fit the entire angular aperture (including rings) into the shorter viewport dimension. */
export function objectFov(
  angularRadius: number,
  aspect: number,
  projection: ProjectionKind = 'perspective',
) {
  if (
    !Number.isFinite(angularRadius) ||
    angularRadius <= 0 ||
    !Number.isFinite(aspect) ||
    aspect <= 0
  )
    throw new RangeError('Object radius and viewport aspect must be positive finite numbers.');
  const k = projection === 'perspective' ? 2 : 4;
  const aperture =
    projection === 'certified'
      ? inverseRadial(
          (0.45 * Math.min(1, aspect)) / ((1 + 10 * CERTIFIED_NONRADIAL) * Math.hypot(aspect, 1)),
        ) * Math.hypot(aspect, 1)
      : 0.45 * Math.min(1, aspect);
  const fov = (k * Math.atan(Math.tan((angularRadius * 2) / k) / aperture) * 180) / Math.PI;
  const calibrated =
    projection === 'certified'
      ? (4 *
          Math.atan(
            Math.tan((fov * Math.PI) / 720) *
              Math.hypot(aspect, 1) *
              inverseRadial(1 / Math.hypot(aspect, 1)),
          ) *
          180) /
        Math.PI
      : fov;
  return Math.min(projection === 'perspective' ? MAX_FOV : 185, Math.max(MIN_FOV, calibrated));
}
import type { ProjectionKind } from '../../shared/projection.ts';
import { CERTIFIED_NONRADIAL, inverseRadial } from '../../shared/certifiedProjection.ts';
