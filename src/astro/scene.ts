// Compile steady light once. Neither the view nor the detector determines which sources exist.
import { depthPerMagnitude, screen } from '../physics/extinction.ts';
import { cross, solveLens } from '../physics/lens.ts';
import line from '../physics/line.json' with { type: 'json' };
import { emissionLines, normalizeSpectrumToV, tiltedSolar } from '../physics/sources.ts';
import { icrs } from './gaia.ts';
import { ICRS_TO_GALACTIC } from './sky.ts';
import { DEG, mul, type Vec3 } from './vec.ts';

export interface SkyScene {
  readonly points: readonly ObservedPoint[];
  readonly fields: readonly EmissionField[];
  /** Applied only to the diffuse Galactic background. */
  readonly screens: readonly ExtinctionScreen[];
}

/** Square equal-area grid in Galactic longitude and sin(latitude). */
export interface EmissionField {
  readonly longitude: number;
  readonly z: number;
  readonly step: number;
  readonly side: number;
  readonly samples: readonly number[];
  /** Radiance per sample unit, W m⁻² sr⁻¹ nm⁻¹. */
  readonly spectrum: readonly number[];
}

/** Optical depth at radius r = profile(r) × spectrum, sampled uniformly from centre to edge. */
export interface ExtinctionScreen {
  readonly centre: Vec3; // Galactic
  readonly radius: number; // radians
  readonly profile: readonly number[];
  readonly spectrum: readonly number[];
}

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
  const ra = model.ra * DEG,
    dec = model.dec * DEG;
  const source = normalizeSpectrumToV(tiltedSolar(-1), model.magnitude);
  const points = solveLens(model).map(({ west, north, gain }): ObservedPoint => ({
    direction: icrs(ra - west / (206265 * Math.cos(dec)), dec + north / 206265),
    spectrum: source.map((flux) => flux * gain),
    intrinsicFwhm: 0,
  }));
  points.push({
    direction: icrs(ra, dec),
    spectrum: normalizeSpectrumToV(tiltedSolar(1), model.galaxyMagnitude),
    intrinsicFwhm: 2 * model.halfLight * Math.sqrt((Math.cbrt(2) - 1) / (Math.SQRT2 - 1)),
  });
  return points;
}

/** The production inputs. A catalogue name is never a rendering instruction. */
export function compileScene(): SkyScene {
  return {
    points: compileLens(cross),
    fields: [
      {
        longitude: line.longitude,
        z: line.z,
        step: line.step,
        side: line.n,
        samples: line.rayleigh,
        spectrum: emissionLines([[line.wavelength, 1]]),
      },
    ],
    screens: [
      {
        centre: mul(ICRS_TO_GALACTIC, icrs(screen.ra, screen.dec)),
        radius: screen.radius,
        profile: screen.av,
        spectrum: depthPerMagnitude,
      },
    ],
  };
}
