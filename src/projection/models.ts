import { CERTIFIED_RADIAL, inverseRadial } from './certificates/certified.ts';
import { DEFAULT_VIEWER_DISTANCE, naturalFov, naturalZoom } from './natural.ts';

export type ProjectionKind = 'perspective' | 'stereographic' | 'certified' | 'natural';
export const PROJECTION_KINDS: readonly ProjectionKind[] = [
  'perspective',
  'stereographic',
  'certified',
  'natural',
];
export function isProjectionKind(value: unknown): value is ProjectionKind {
  return PROJECTION_KINDS.includes(value as ProjectionKind);
}

/**
 * Screen-plane half-height for a vertical angular field of view in radians.
 * For 'natural' it is the eye's perspective plane, 1/viewer, independent of the FOV;
 * the FOV enters through naturalPlaneZoom instead.
 */
export function angularPlaneScale(
  fovRad: number,
  projection: ProjectionKind = 'perspective',
  aspect = 1,
  viewer = DEFAULT_VIEWER_DISTANCE,
) {
  const max = projection === 'perspective' ? Math.PI : 2 * Math.PI;
  if (!(Number.isFinite(fovRad) && fovRad > 0 && fovRad < max))
    throw new RangeError('FOV outside projection domain.');
  if (!(Number.isFinite(aspect) && aspect > 0)) throw new RangeError('Invalid viewport aspect.');
  if (projection === 'natural') {
    if (!(Number.isFinite(viewer) && viewer > 0)) throw new RangeError('Invalid viewer distance.');
    return 1 / viewer;
  }
  if (projection === 'certified') {
    const diagonal = Math.hypot(aspect, 1);
    return (2 * Math.tan(fovRad / 4)) / (diagonal * inverseRadial(1 / diagonal));
  }
  return projection === 'perspective' ? Math.tan(fovRad / 2) : 2 * Math.tan(fovRad / 4);
}

/** Conformal zoom of the natural projection for a vertical FOV. */
export function naturalPlaneZoom(fovRad: number, viewer = DEFAULT_VIEWER_DISTANCE) {
  return naturalZoom(fovRad, 1, viewer);
}

/** Convert actual edge-midpoint angular FOV between viewport axes (extents in half-heights). */
export function axisFov(
  fov: number,
  from: number,
  to: number,
  projection: ProjectionKind,
  viewer = DEFAULT_VIEWER_DISTANCE,
) {
  if (projection === 'natural') return naturalFov(naturalZoom(fov, from, viewer), to, viewer);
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
  viewer = DEFAULT_VIEWER_DISTANCE,
) {
  return (
    (height / (2 * angularPlaneScale(fov, projection, aspect, viewer))) *
    (projection === 'certified'
      ? 1 + CERTIFIED_RADIAL
      : projection === 'natural'
        ? naturalPlaneZoom(fov, viewer)
        : 1)
  );
}
