/**
 * Viewer-matched ("natural") projection.
 *
 * The eye sits on the screen normal through the principal point, at distance `viewer`
 * measured in viewport half-heights. A screen point at plane radius P (in eye distances)
 * is seen at the visual angle phi = atan(P). A sky direction at angle theta from the optical
 * axis is shown at the visual angle
 *
 *   tan(phi / 2) = k * tan(theta / 2),   k = tan(phiEdge / 2) / tan(thetaEdge / 2),
 *
 * with unchanged azimuth. This is the unique rotationally symmetric conformal map of the sky
 * cap onto the visual cap of the screen, so shapes seen from the eye are locally exact
 * (perceived anisotropy 1). When the requested field equals the screen's own visual angle,
 * k = 1 and the map is rectilinear perspective for that eye: a window onto the real sky.
 *
 * Plane conventions: `s` is the stereographic plane used by the other angular projections,
 * |s| = 2 tan(theta / 2); `p` is the eye's perspective plane, |p| = tan(phi).
 */

/** CSS reference pixel: 1/96 inch seen from a nominal 28-inch arm's length (CSS Values 4). */
export const REFERENCE_VIEWING_DISTANCE_PX = 96 * 28;
/** Used only when no CSS viewport height is known, e.g. a bare Three.js camera. */
export const DEFAULT_VIEWER_DISTANCE = (2 * REFERENCE_VIEWING_DISTANCE_PX) / 800;

/** Eye distance in viewport half-heights for a CSS viewport height. */
export function viewerDistance(
  heightCss: number,
  viewingDistancePx = REFERENCE_VIEWING_DISTANCE_PX,
) {
  if (!(Number.isFinite(heightCss) && heightCss > 0))
    throw new RangeError('Viewport height must be a positive finite number.');
  if (!(Number.isFinite(viewingDistancePx) && viewingDistancePx > 0))
    throw new RangeError('Viewing distance must be a positive finite number.');
  return (2 * viewingDistancePx) / heightCss;
}

/** Conformal zoom k mapping a full angular field onto a screen half-extent (in half-heights). */
export function naturalZoom(fovRad: number, extent: number, viewer: number) {
  return Math.tan(Math.atan(extent / viewer) / 2) / Math.tan(fovRad / 4);
}

/** Full angular field across a screen half-extent for a given zoom k. */
export function naturalFov(zoom: number, extent: number, viewer: number) {
  return 4 * Math.atan(Math.tan(Math.atan(extent / viewer) / 2) / zoom);
}

/** Eye perspective plane -> stereographic plane. Total on the whole plane. */
export function naturalToStereo(px: number, py: number, zoom: number): [number, number] {
  const f = 2 / (zoom * (1 + Math.sqrt(1 + px * px + py * py)));
  return [px * f, py * f];
}

/** Stereographic plane -> eye perspective plane; null beyond the eye's 90-degree visual cone. */
export function stereoToNatural(sx: number, sy: number, zoom: number): [number, number] | null {
  const tau2 = (zoom * zoom * (sx * sx + sy * sy)) / 4;
  const w = 1 - tau2;
  if (!(w > 1e-12)) return null;
  return [(zoom * sx) / w, (zoom * sy) / w];
}

/**
 * Local scales for a direction at cos(theta) = c: the perceived linear magnification
 * (visual radians per sky radian, the same in every direction) and cos(phi).
 * Screen solid angle per sky steradian follows as magnification^2 / cos^3(phi) in eye units.
 */
export function naturalLocal(c: number, zoom: number) {
  const a = 1 + c + zoom * zoom * (1 - c),
    b = 1 + c - zoom * zoom * (1 - c);
  return { magnification: (2 * zoom) / a, cosPhi: b / a, a, b };
}
