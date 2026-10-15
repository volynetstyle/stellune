import { CERTIFIED_RADIAL, inverseRadial } from './certificates/certified.ts';

export type ProjectionKind = 'perspective' | 'stereographic' | 'certified';

/** Screen-plane half-height for a vertical angular field of view in radians. */
export function angularPlaneScale(
  fovRad: number,
  projection: ProjectionKind = 'perspective',
  aspect = 1,
) {
  const max = projection === 'perspective' ? Math.PI : 2 * Math.PI;
  if (!(Number.isFinite(fovRad) && fovRad > 0 && fovRad < max))
    throw new RangeError('FOV outside projection domain.');
  if (!(Number.isFinite(aspect) && aspect > 0)) throw new RangeError('Invalid viewport aspect.');
  if (projection === 'certified') {
    const diagonal = Math.hypot(aspect, 1);
    return (2 * Math.tan(fovRad / 4)) / (diagonal * inverseRadial(1 / diagonal));
  }
  return projection === 'perspective' ? Math.tan(fovRad / 2) : 2 * Math.tan(fovRad / 4);
}

/** Convert actual edge-midpoint angular FOV between viewport axes. */
export function axisFov(fov: number, from: number, to: number, projection: ProjectionKind) {
  const k = projection === 'perspective' ? 2 : 4;
  const diagonal = Math.hypot(from, to);
  const ratio =
    projection === 'certified'
      ? inverseRadial(to / diagonal) / inverseRadial(from / diagonal)
      : to / from;
  return k * Math.atan(Math.tan(fov / k) * ratio);
}

export function centralPixelsPerRadian(
  fov: number,
  height: number,
  projection: ProjectionKind,
  aspect = 1,
) {
  return (
    (height / (2 * angularPlaneScale(fov, projection, aspect))) *
    (projection === 'certified' ? 1 + CERTIFIED_RADIAL : 1)
  );
}
