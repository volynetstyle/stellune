// What the air takes, per band, from what is seen at an elevation: along the bent ray, from the map that the image is
// drawn with (rayMap). The app explains a colour with it.
import type { BandCoefficients } from './atmosphere.ts';
import { REFRACTION_MAP_BELOW } from './refraction.ts';

/** Bands of the red (642.5 nm) and the blue (442.5 nm) shown to a reader. */
export const RED_BAND = 10,
  BLUE_BAND = 2;

/** A channel of the map at the sine of an apparent elevation (atElevation in atmosphere.wgsl). */
export function atElevation(rays: Float32Array, sine: number, channel: number) {
  const last = rays.length / 4 - 1,
    x = ((Math.sign(sine) * Math.sqrt(Math.abs(sine)) + REFRACTION_MAP_BELOW) / (1 + REFRACTION_MAP_BELOW)) * last;
  const i = Math.max(0, Math.min(last - 1, Math.floor(x))),
    f = Math.max(0, Math.min(1, x - i));
  return rays[4 * i + channel]! * (1 - f) + rays[4 * i + 4 + channel]! * f;
}

/** Transmission of a band there (seenThrough in atmosphere.wgsl). */
export const airTransmission = (
  rays: Float32Array,
  { rayleigh, aerosol, ozone }: BandCoefficients,
  sine: number,
  band: number,
) =>
  Math.exp(
    -(
      rayleigh[band]! * atElevation(rays, sine, 0) +
      aerosol[band]! * atElevation(rays, sine, 1) +
      ozone[band]! * atElevation(rays, sine, 2)
    ),
  );
