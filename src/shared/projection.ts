export type ProjectionKind = 'perspective' | 'stereographic';

/** Screen-plane half-height for a vertical angular field of view in radians. */
export function angularPlaneScale(fovRad: number, projection: ProjectionKind = 'perspective') {
  const max = projection === 'perspective' ? Math.PI : 2 * Math.PI;

  if (!(Number.isFinite(fovRad) && fovRad > 0 && fovRad < max))
    throw new RangeError('FOV outside projection domain.');

  return projection === 'perspective' ? Math.tan(fovRad / 2) : 2 * Math.tan(fovRad / 4);
}
