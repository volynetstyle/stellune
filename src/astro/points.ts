import { solveLens, type cross } from '../physics/lens.ts';
import { reflectedIrradiance } from '../physics/sources.ts';
import { icrs } from './gaia.ts';
import { DEG, type Vec3 } from './vec.ts';

/** A steady source at infinity, before observer motion and atmospheric transport. */
export interface ObservedPoint {
  /** ICRS unit vector. */
  readonly direction: Vec3;
  /** Spectral irradiance in the 16 bands, W m⁻² nm⁻¹. */
  readonly spectrum: readonly number[];
  /** Circular Moffat β = 3 FWHM in arcseconds, zero for an unresolved source. */
  readonly intrinsicFwhm: number;
}

/** Compile the images of a steady source and the foreground light once per scene. */
export function compileLens(model: typeof cross): readonly ObservedPoint[] {
  const ra = model.ra * DEG, dec = model.dec * DEG;
  const source = reflectedIrradiance(model.magnitude, -1);
  const points = solveLens(model).map(({ west, north, gain }): ObservedPoint => ({
    direction: icrs(ra - west / (206265 * Math.cos(dec)), dec + north / 206265),
    spectrum: source.map((flux) => flux * gain),
    intrinsicFwhm: 0,
  }));
  points.push({
    direction: icrs(ra, dec),
    spectrum: reflectedIrradiance(model.galaxyMagnitude, 1),
    intrinsicFwhm: 2 * model.halfLight * Math.sqrt((Math.cbrt(2) - 1) / (Math.SQRT2 - 1)),
  });
  return points;
}
