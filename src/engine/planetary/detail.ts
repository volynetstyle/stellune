/** Physical projected radius, in framebuffer pixels. No detail is requested for point sources. */
export function planetDetailLevel(radiusPixels: number, visible: boolean): 0 | 1 | 2 | 3 {
  if (!visible || !Number.isFinite(radiusPixels) || radiusPixels < 6) return 0;
  if (radiusPixels < 48) return 1;
  return radiusPixels < 160 ? 2 : 3;
}
import type { PlanetAsset } from './types.ts';

/** Bounding radius for the radial DEM, reference body, atmosphere and rings. */
export function planetExtentMeters(asset: PlanetAsset, useHeight = true): number {
  const reference = Math.max(...asset.shape.referenceEllipsoid.radiiMeters);
  let extent = reference;
  if (useHeight && asset.shape.height) {
    const height = asset.shape.height;
    for (const value of height.values)
      extent = Math.max(extent, height.datum!.radiusMeters + value);
  }
  for (const layer of asset.atmosphere?.layers ?? []) {
    extent = Math.max(extent, reference + layer.topAltitudeMeters);
  }
  return Math.max(extent, asset.rings?.outerRadiusMeters ?? 0);
}
