// The lines of sight of the sky map, one for each of its rows, from the eye to the end of the air or to the ground. They
// depend on the air of the place and not on what lights it, so they are followed once per place, in float64, and as light
// goes: the air bends them. In air that is alike all around, n · r · sin p stays the same along a ray (Bouguer), n being
// the refractive index, r the distance from the Earth's centre and p the ray's angle to the vertical. With x = n · r and
// that constant c, the way along the ray, l, and the angle at the Earth's centre, a, are integrals over q = x · cos p,
// which grows from the eye to the end also through the lowest point of a ray, where the height does not:
//
//   q² = x² − c²      dl = dq / (dx/dr)      da = c / (x · r) · dl
//
// A row is cut into SIGHT_STEPS steps, even in the root of the height over its lowest point, as those of the light field
// (lut.wgsl): where the air is dense, and high up where the last light of the Sun is. Of each the columns of what it passes
// are summed finely, and the light in it is taken in one place (skytable.wgsl).
import { bandCoefficients, PROFILE_SAMPLES, type AtmosphereProfile, type AtmosphereSettings } from './atmosphere.ts';
import { REFRACTION_REFERENCE_BAND } from './refraction.ts';
import { lowerAirglow, nightDiffuse, upperAirglow } from './sources.ts';
import {
  AIR_REFRACTIVITY,
  BAND_COUNT,
  CIE_V_SCOTOPIC,
  CIE_X,
  CIE_Y,
  CIE_Z,
  RAYLEIGH_CROSS_SECTION,
  STANDARD_NUMBER_DENSITY,
} from './spectralData.ts';

export const SIGHT_ROWS = 256;
export const SIGHT_STEPS = 64;
/** Floats of a step: the height of the place where its light is taken (km), the cosine of the ray's angle to the vertical
 *  there, the sine and the cosine of the angle from the eye at the Earth's centre; the columns of molecules, aerosol and
 *  ozone in it (km); 0. */
export const SIGHT_FLOATS = 8;
/** Heights of the shells that glow at night, km above the ground sphere (sources.ts). */
const LOWER_GLOW = 90,
  UPPER_GLOW = 275;

/** The elevation of a row of the sky map: as skyDirection in skymap.wgsl. */
export function rowElevation(row: number, rows = SIGHT_ROWS) {
  const s = 1 - (2 * (row + 0.5)) / rows;
  return Math.sign(s) * s * s * 0.5 * Math.PI;
}

/** Gauss and Legendre on [0, 1]. */
const NODES = [0.0694318442029737, 0.3300094782075719, 0.6699905217924281, 0.9305681557970263],
  WEIGHTS = [0.1739274225687269, 0.3260725774312731, 0.3260725774312731, 0.1739274225687269];
/** The slope of the density is taken over this far on both sides, km. */
const NEAR = 0.01;
/** Scattering by the air in green light, km⁻¹, against which the aerosol's extinction there weighs. */
const AIR_GREEN = RAYLEIGH_CROSS_SECTION[6]! * STANDARD_NUMBER_DENSITY * 1000;
/**
 * Where in a step its light is taken, from the middle of its way (0) to the middle of what scatters in it (1). The mean
 * of light that grows with height by e over a km, in air that thins by e over H km, is met at 1 − H / 2a. In twilight the
 * light grows as fast as the air thins, and by day it hardly changes and any place will do.
 */
const LEAN = 0.5;

/**
 * Per row `steps` times SIGHT_FLOATS, and once more: whether it ends on the ground, sine and cosine of the angle at which
 * it does, 0; how much longer its way through the two glowing shells is than straight up, 0, 0.
 * `radiusKm`: from the Earth's centre to where the profile begins; `eyeKm`: the eye above it.
 */
export function sightTable(
  { topKm, table }: Pick<AtmosphereProfile, 'topKm' | 'table'>,
  radiusKm: number,
  eyeKm: number,
  {
    elevations = Array.from({ length: SIGHT_ROWS }, (_, row) => rowElevation(row)),
    steps = SIGHT_STEPS,
    refractivity = AIR_REFRACTIVITY[REFRACTION_REFERENCE_BAND]!,
  } = {},
): Float32Array<ArrayBuffer> {
  const eye = Math.min(Math.max(eyeKm, 1e-4), topKm - 1e-3),
    last = PROFILE_SAMPLES - 1,
    out = new Float32Array(elevations.length * (steps + 1) * SIGHT_FLOATS);

  // The air at a height, between the samples of the profile as constituentAt() has it, and how fast its density changes.
  let molecules = 0,
    aerosol = 0,
    ozone = 0,
    slope = 0;
  const slopes = new Float64Array(PROFILE_SAMPLES);
  const air = (h: number) => {
    const x = Math.min(1, Math.sqrt(Math.max(0, h) / topKm)) * last,
      i = Math.min(Math.floor(x), last - 1),
      f = x - i,
      at = 4 * i;
    molecules = table[at]! + (table[at + 4]! - table[at]!) * f;
    aerosol = table[at + 1]! + (table[at + 5]! - table[at + 1]!) * f;
    ozone = table[at + 2]! + (table[at + 6]! - table[at + 2]!) * f;
    slope = slopes[i]! + (slopes[i + 1]! - slopes[i]!) * f;
  };
  const densityAt = (h: number) => (air(h), molecules);
  for (const [i] of slopes.entries()) {
    const h = topKm * (i / last) ** 2,
      low = Math.max(0, h - NEAR),
      high = Math.min(topKm, h + NEAR);
    slopes[i] = (densityAt(high) - densityAt(low)) / (high - low);
  }
  /** x = n · r at a height, whose air is then known, and dx/dr there. */
  const optical = (h: number) => (air(h), (1 + refractivity * molecules) * (radiusKm + h));
  const growth = (h: number) => 1 + refractivity * (molecules + (radiusKm + h) * slope);
  /** The height where x is `x`, near `h`, and its air. */
  const heightAt = (x: number, h: number) => {
    for (let i = 0; i < 20; i++) {
      const off = optical(h) - x;
      if (Math.abs(off) < 1e-9) break;
      h = Math.max(0, h - off / growth(h));
      if (h === 0 && off > 0) break;
    }
    return h;
  };

  const xEye = optical(eye),
    xGround = optical(0);
  elevations.forEach((elevation, row) => {
    const c = xEye * Math.cos(elevation),
      down = elevation < 0,
      ground = down && c <= xGround;
    const lowest = !down ? eye : ground ? 0 : heightAt(c, eye);
    // √(x² − c²) at a height over the lowest.
    const reach = (h: number) => {
      const x = optical(h);
      return Math.sqrt(Math.max(0, (x - c) * (x + c)));
    };
    const first = down ? -Math.sqrt(Math.max(0, eye - lowest)) : 0,
      end = ground ? 0 : Math.sqrt(topKm - lowest);
    let at = row * (steps + 1) * SIGHT_FLOATS,
      h = eye,
      a = 0,
      from = xEye * Math.sin(elevation);
    for (let i = 1; i <= steps; i++, at += SIGHT_FLOATS) {
      const s = first + ((end - first) * i) / steps,
        up = s > 0 || (!ground && i === steps),
        to = (up ? 1 : -1) * reach(lowest + s * s),
        whole = to - from;
      let turned = 0,
        scattered = 0,
        moment = 0,
        columns0 = 0,
        columns1 = 0,
        columns2 = 0;
      for (let k = 0; k < NODES.length; k++) {
        const q = from + whole * NODES[k]!,
          x = Math.sqrt(q * q + c * c);
        h = heightAt(x, h);
        const way = (whole * WEIGHTS[k]!) / growth(h),
          scatters = way * (AIR_GREEN * molecules + aerosol);
        columns0 += way * molecules;
        columns1 += way * aerosol;
        columns2 += way * ozone;
        turned += (way * c) / (x * (radiusKm + h));
        scattered += scatters;
        moment += scatters * NODES[k]!;
      }
      const share = 0.5 + LEAN * (scattered > 0 ? moment / scattered - 0.5 : 0),
        q = from + whole * share,
        x = Math.sqrt(q * q + c * c),
        angle = a + turned * share;
      h = heightAt(x, h);
      out[at] = h;
      out[at + 1] = q / x;
      out[at + 2] = Math.sin(angle);
      out[at + 3] = Math.cos(angle);
      out[at + 4] = columns0;
      out[at + 5] = columns1;
      out[at + 6] = columns2;
      a += turned;
      from = to;
    }
    // Van Rhijn: 1 / cos p where the ray passes a shell, in the straight air above all that bends it.
    const longer = (z: number) => 1 / Math.sqrt(1 - (c / (radiusKm + z)) ** 2);
    out.set(
      ground
        ? [1, Math.sin(a), Math.cos(a), 0, 0, 0, 0, 0]
        : [0, 0, 1, 0, longer(LOWER_GLOW), longer(UPPER_GLOW), 0, 0],
      at,
    );
  });
  return out;
}

export interface NightSky {
  /** Per row X, Y, Z (cd/m²) and V′ of what comes when neither the Sun nor the Moon lights the air. */
  readonly rows: Float32Array<ArrayBuffer>;
  /** The irradiance of horizontal ground by it, W m⁻² nm⁻¹, per band. */
  readonly ground: Float32Array<ArrayBuffer>;
}
/**
 * The night's own light along the rows of a sightTable: the glow of the high air through the air under it, the light of
 * the whole night sky scattered once by that air, and the ground that both of them light. It is the same all night.
 */
export function nightSky(sight: Float32Array, settings: AtmosphereSettings): NightSky {
  const { rayleigh, aerosol, ozone } = bandCoefficients(settings),
    length = (SIGHT_STEPS + 1) * SIGHT_FLOATS,
    rows = new Float32Array(4 * SIGHT_ROWS),
    ground = new Float32Array(BAND_COUNT);
  for (let b = 0; b < BAND_COUNT; b++) {
    const light = new Float64Array(SIGHT_ROWS),
      left = new Float64Array(SIGHT_ROWS);
    let irradiance = 0;
    for (let row = 0; row < SIGHT_ROWS; row++) {
      let through = 1,
        sum = 0,
        at = row * length;
      for (let i = 0; i < SIGHT_STEPS; i++, at += SIGHT_FLOATS) {
        const r = rayleigh[b]! * sight[at + 4]!,
          m = aerosol[b]! * sight[at + 5]!,
          depth = r + m + ozone[b]! * sight[at + 6]!,
          lost = -Math.expm1(-depth);
        if (depth > 0) sum += (through * lost * 0.5 * (r + m * settings.aerosolAlbedo) * nightDiffuse[b]!) / depth;
        through *= 1 - lost;
      }
      if (sight[at]) left[row] = through;
      else sum += through * (lowerAirglow[b]! * sight[at + 4]! + upperAirglow[b]! * sight[at + 5]!);
      light[row] = sum;
      const e = rowElevation(row);
      // dω = 2π cos e · de, and |de| = 2π |s| / SIGHT_ROWS for a row.
      if (e > 0)
        irradiance +=
          sum * Math.sin(e) * 2 * Math.PI * Math.cos(e) * ((2 * Math.PI * Math.sqrt(e / (0.5 * Math.PI))) / SIGHT_ROWS);
    }
    ground[b] = irradiance;
    for (let row = 0; row < SIGHT_ROWS; row++) {
      const l = light[row]! + (left[row]! * settings.groundAlbedo[b]! * irradiance) / Math.PI;
      rows[4 * row]! += 683 * l * CIE_X[b]!;
      rows[4 * row + 1]! += 683 * l * CIE_Y[b]!;
      rows[4 * row + 2]! += 683 * l * CIE_Z[b]!;
      rows[4 * row + 3]! += 1700 * l * CIE_V_SCOTOPIC[b]!;
    }
  }
  return { rows, ground };
}
