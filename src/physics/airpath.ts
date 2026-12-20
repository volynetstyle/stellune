// What the air takes from a direct beam on its way to the observer, per band: the slant columns of the place's medium
// along the straight chord at the apparent elevation. The app explains a colour with it; the image never reads it.
import type { Site } from '../astro/earth.ts';
import {
  atmosphereProfile,
  bandCoefficients,
  PROFILE_SAMPLES,
  type AtmosphereProfile,
  type AtmosphereSettings,
} from './atmosphere.ts';
import { placeColumn } from './place.ts';
import { BAND_COUNT } from './spectralData.ts';

/** Bands of the red (642.5 nm) and the blue (442.5 nm) shown to a reader. */
export const RED_BAND = 10,
  BLUE_BAND = 2;

let settings: AtmosphereSettings | undefined, profile: AtmosphereProfile;

/** Transmission per band at the sine of an apparent elevation; undefined when the chord meets the ground. */
export function airTransmission(
  site: Site,
  eyeHeight: number,
  atmosphere: AtmosphereSettings,
  sine: number,
): number[] | undefined {
  if (settings !== atmosphere) {
    profile = atmosphereProfile(atmosphere);
    settings = atmosphere;
  }
  const { earthRadiusKm: R, observerKm: h } = placeColumn(site, eyeHeight);
  const impact2 = (R + h) ** 2 * (1 - sine * sine);
  // Looking down, the beam crosses the air between its lowest point and the eye twice.
  const perigee = Math.sqrt(impact2) - R;
  if (sine < 0 && perigee < 0) return undefined;
  const along = (z: number) => Math.sqrt(Math.max(0, (R + z) ** 2 - impact2));
  const { topKm, table } = profile;
  const columns = [0, 0, 0];
  for (let i = 1; i < PROFILE_SAMPLES; i++) {
    const z0 = topKm * ((i - 1) / (PROFILE_SAMPLES - 1)) ** 2,
      z1 = topKm * (i / (PROFILE_SAMPLES - 1)) ** 2;
    let length = z1 > h ? along(z1) - along(Math.max(z0, h)) : 0;
    if (sine < 0 && z0 < h && z1 > perigee) length += 2 * (along(Math.min(z1, h)) - along(Math.max(z0, perigee)));
    if (length > 0)
      for (let k = 0; k < 3; k++) columns[k]! += (length * (table[4 * i + k]! + table[4 * i + k - 4]!)) / 2;
  }
  const { rayleigh, aerosol, ozone } = bandCoefficients(atmosphere);
  return Array.from({ length: BAND_COUNT }, (_, b) =>
    Math.exp(-(rayleigh[b]! * columns[0]! + aerosol[b]! * columns[1]! + ozone[b]! * columns[2]!)),
  );
}
