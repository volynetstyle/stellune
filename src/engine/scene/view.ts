/** Angular camera limits in degrees; the lower limit resolves even the outer planets. */
export const MIN_FOV = 0.0001;
export const MAX_FOV = 100;

/** Fit the entire angular aperture (including rings) into the shorter viewport dimension. */
export function objectFov(angularRadius: number, aspect: number) {
  if (
    !Number.isFinite(angularRadius) ||
    angularRadius <= 0 ||
    !Number.isFinite(aspect) ||
    aspect <= 0
  )
    throw new RangeError('Object radius and viewport aspect must be positive finite numbers.');
  const fov =
    (2 * Math.atan(Math.tan(angularRadius) / (0.45 * Math.min(1, aspect))) * 180) / Math.PI;
  return Math.min(MAX_FOV, Math.max(MIN_FOV, fov));
}
