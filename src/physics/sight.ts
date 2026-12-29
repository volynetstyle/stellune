// The lines of sight of the sky map, one for each of its rows, from the eye to the end of the air or to the ground. They
// depend on the air of the place and not on what lights it, so they are followed once per place, in float64, and as light
// goes: the air bends them. Along a ray of length l, h being its height, a the angle at the Earth's centre from the eye to
// it and p its angle to the vertical there,
//
//   dh/dl = cos p      da/dl = sin p / r      dp/dl = −sin p · (1/r + n′/n)      (Bouguer: n · r · sin p stays the same)
//
// A row is cut into SIGHT_STEPS steps, even in the root of the height over its lowest point, as those of the light field
// (lut.wgsl): where the air is dense, and high up where the last light of the Sun is. Of each the columns of what it passes are
// summed finely, and the light in it is taken in its middle (skytable.wgsl).
import { constituentAt, type AtmosphereProfile } from './atmosphere.ts';
import { REFRACTION_REFERENCE_BAND } from './refraction.ts';
import { AIR_REFRACTIVITY } from './spectralData.ts';

export const SIGHT_ROWS = 256;
export const SIGHT_STEPS = 64;
/** Floats of a step: the height of its middle (km), the cosine of the ray's angle to the vertical there, the sine and the
 *  cosine of the angle from the eye at the Earth's centre; the columns of molecules, aerosol and ozone in it (km). */
export const SIGHT_FLOATS = 8;
/** Heights of the shells that glow at night, km above the ground sphere (sources.ts). */
const LOWER_GLOW = 90,
  UPPER_GLOW = 275;

/** The elevation of a row of the sky map: as skyDirection in skymap.wgsl. */
export function rowElevation(row: number, rows = SIGHT_ROWS) {
  const s = 1 - (2 * (row + 0.5)) / rows;
  return Math.sign(s) * s * s * 0.5 * Math.PI;
}

/** Of a step in the summing: this far, and by this much of the distance from the eye further away (km). */
const FINE = 0.01,
  GROWS = 0.04;

/**
 * Per row `steps` times SIGHT_FLOATS, and once more: whether it ends on the ground, sine and cosine of the angle at which
 * it does, 0; how much longer its way through the two glowing shells is than straight up, 0, 0.
 * `radiusKm`: from the Earth's centre to where the profile begins; `eyeKm`: the eye above it.
 */
export function sightTable(
  profile: AtmosphereProfile,
  radiusKm: number,
  eyeKm: number,
  {
    elevations = Array.from({ length: SIGHT_ROWS }, (_, row) => rowElevation(row)),
    steps = SIGHT_STEPS,
    refractivity = AIR_REFRACTIVITY[REFRACTION_REFERENCE_BAND]!,
  } = {},
): Float32Array<ArrayBuffer> {
  const { topKm } = profile,
    eye = Math.min(Math.max(eyeKm, 1e-4), topKm - 1e-3),
    out = new Float32Array(elevations.length * (steps + 1) * SIGHT_FLOATS);
  /** n′/n. */
  const EPSILON = 0.01;
  const bend = (h: number) => {
    const low = Math.max(0, h - EPSILON),
      high = Math.max(low + EPSILON, h + EPSILON);
    const slope = (constituentAt(profile, high, 0) - constituentAt(profile, low, 0)) / (high - low);
    return (refractivity * slope) / (1 + refractivity * constituentAt(profile, h, 0));
  };
  // The state of a ray, and a step of Runge and Kutta of the fourth order from it.
  let h = 0,
    a = 0,
    p = 0;
  const move = (dl: number) => {
    const [h0, a0, p0] = [h, a, p];
    let [dh, da, dp] = [0, 0, 0];
    for (let i = 0; i < 4; i++) {
      const r = radiusKm + h,
        sine = Math.sin(p),
        up = Math.cos(p),
        turn = sine / r,
        fall = -sine * (1 / r + bend(h)),
        weight = i === 1 || i === 2 ? 1 / 3 : 1 / 6,
        reach = i === 2 ? dl : 0.5 * dl;
      dh += weight * up;
      da += weight * turn;
      dp += weight * fall;
      h = h0 + reach * up;
      a = a0 + reach * turn;
      p = p0 + reach * fall;
    }
    h = h0 + dl * dh;
    a = a0 + dl * da;
    p = p0 + dl * dp;
  };
  /** How far a ray goes, whether it ends on the ground, and how far from the eye and how high it is lowest. */
  const follow = (elevation: number) => {
    h = eye;
    a = 0;
    p = 0.5 * Math.PI - elevation;
    let lowest = 0,
      height = eye;
    for (let l = 0; ; ) {
      const dl = FINE + GROWS * l,
        [h0, a0, p0] = [h, a, p];
      move(dl);
      if (h > 0 && h < topKm) {
        l += dl;
        if (h < height) [lowest, height] = [l, h];
        continue;
      }
      const ground = h <= 0;
      let low = 0,
        high = dl;
      for (let i = 0; i < 40; i++) {
        const middle = 0.5 * (low + high);
        [h, a, p] = [h0, a0, p0];
        move(middle);
        if (h > 0 && h < topKm) low = middle;
        else high = middle;
      }
      const length = l + low;
      return ground ? { length, ground, lowest: length, height: 0 } : { length, ground, lowest, height };
    }
  };
  /**
   * The distance from the eye at each share of the steps. A straight ray gains `rise` over its lowest point, from which it
   * climbs by the cosine `up`, in √(rise · (2r + rise) + (r · up)²) − r · up; the bent one by so much of its own way.
   */
  const cuts = ({ length, ground, lowest, height }: ReturnType<typeof follow>, elevation: number) => {
    const r = radiusKm + height,
      up = lowest === 0 ? Math.sin(elevation) : ground ? Math.abs(Math.cos(p)) : 0;
    const way = (rise: number) => (rise * (2 * r + rise)) / (Math.sqrt(rise * (2 * r + rise) + (r * up) ** 2) + r * up);
    const before = eye - height,
      after = ground ? 0 : topKm - height,
      first = -Math.sqrt(before),
      last = Math.sqrt(after);
    return (share: number) => {
      const s = first + (last - first) * share;
      return s < 0 ? lowest * (1 - way(s * s) / way(before)) : ground ? length : lowest + ((length - lowest) * way(s * s)) / way(after);
    };
  };

  const invariant = (1 + refractivity * constituentAt(profile, eye, 0)) * (radiusKm + eye),
    met = [0, 0, 0];
  elevations.forEach((elevation, row) => {
    const ray = follow(elevation),
      { ground } = ray,
      cut = cuts(ray, elevation);
    h = eye;
    a = 0;
    p = 0.5 * Math.PI - elevation;
    let at = row * (steps + 1) * SIGHT_FLOATS;
    for (let i = 0; i < steps; i++, at += SIGHT_FLOATS) {
      const from = cut(i / steps),
        whole = cut((i + 1) / steps) - from;
      // Simpson's rule on pairs of moves, as many on each side of the middle.
      const half = Math.ceil(whole / (2 * (FINE + GROWS * from))),
        dl = whole / (4 * half);
      met.fill(0);
      for (let pair = 0; pair < 2 * half; pair++) {
        if (pair === half) {
          out[at] = h;
          out[at + 1] = Math.cos(p);
          out[at + 2] = Math.sin(a);
          out[at + 3] = Math.cos(a);
        }
        for (let k = 0; k < 3; k++) {
          if (k) move(dl);
          for (let c = 0; c < 3; c++) met[c]! += (k === 1 ? 4 : 1) * constituentAt(profile, h, c);
        }
      }
      for (let c = 0; c < 3; c++) out[at + 4 + c] = (met[c]! * dl) / 3;
    }
    // Van Rhijn: 1 / cos p where the ray passes a shell, in the straight air above all that bends it.
    const longer = (z: number) => 1 / Math.sqrt(1 - ((invariant * Math.cos(elevation)) / (radiusKm + z)) ** 2);
    out.set(
      ground
        ? [1, Math.sin(a), Math.cos(a), 0, 0, 0, 0, 0]
        : [0, 0, 1, 0, longer(LOWER_GLOW), longer(UPPER_GLOW), 0, 0],
      at,
    );
  });
  return out;
}
