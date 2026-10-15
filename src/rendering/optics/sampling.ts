import { ARCSECONDS_PER_RADIAN } from '../../core/units/index.ts';
import { centralPixelsPerRadian, type ProjectionKind } from '../../projection/models.ts';
import { psfFwhmArcseconds, type OpticalProfile } from '../../science/optics/psf.ts';

/** Pixel width at screen center for the selected projection. Minimum width is a sampling choice. */
export function psfFwhmPixels(
  profile: OpticalProfile,
  verticalFovDegrees: number,
  heightPixels: number,
  minimumPixels = 0.85,
  projection: ProjectionKind = 'perspective',
  aspect = 1,
  viewer?: number,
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
    viewer,
  );
  return Math.max(minimumPixels, fwhmRadians * pixelsPerRadian);
}
