// Sunlight inside the air, which bends it. The air is a stack of shells, and along a ray p = n·r·sin θ stays the same
// (Bouguer), θ being its angle to the vertical. n·r runs in a straight line with r inside a shell, so that the way of a
// ray through it and the turn it takes there are closed formulas.
//
// Radiance over n² is kept along a ray. So the air changes the light of a source twice: the rays take another way
// through it, and the disc is seen flattened, under a smaller angle, and lights less. On a surface that faces the
// source's true place, over the light above the air:
//
//   E = mean over the disc of T · n² · (sin θₐ / sin θₜ) · dθₐ/dθₜ      θₐ where the ray is seen, θₜ its true place.
//
// With straight rays the shadow of the Earth stands too high, and the twilight zenith is 7 to 8 % too dark
// (spec/validation.md).
import {
  constituentAt,
  FREE_TROPOSPHERE,
  PROFILE_SAMPLES,
  type AtmosphereProfile,
  type BandCoefficients,
} from './atmosphere.ts';
import { AIR_REFRACTIVITY, BAND_COUNT } from './spectralData.ts';

/** The table (atmosphere.wgsl SUNLIGHT_*): by the source's angle above the edge of the shadow, and by height. */
export const SUNLIGHT_ANGLES = 128;
export const SUNLIGHT_HEIGHTS = 128;
/** The heights, and after them the eye's own: the light that comes to it is not read between two of them. */
export const SUNLIGHT_ROWS = SUNLIGHT_HEIGHTS + 1;
/**
 * An angle whose half has the tangent t stands at t / (t + CROWD), so that the columns are as dense near the edge as the
 * light needs it: from the top of the air the whole troposphere is under one degree of it. The last one is at SPAN,
 * 109°, beyond the zenith at any height.
 */
export const SUNLIGHT_CROWD = 0.05;
export const SUNLIGHT_SPAN = 1.4;
/** The radius of the Sun's disc from 1 au. That of the Moon is within 8 % of it. */
const DISC = (0.26656 * Math.PI) / 180;
/** Rays across the disc. */
const ACROSS = 8;
/** Stands for no light at all. */
const DARK = 64;
/** Rays that come down to the ground, dense at the horizon. */
const STEEP = 160;
/** Rays nearly level at a row, by their angle there: the light changes fastest with the angle where they are. */
const NEARLY_LEVEL = [0.1, 0.2, 0.3, 0.4].map((degrees) => (degrees * Math.PI) / 180);
/** Nearer to the zenith than this the light is that of this angle: no ray of the disc may pass over it. */
const LEAST_ANGLE = Math.PI / 180;

export interface Sunlight {
  /**
   * −ln of the light, per band: 4 layers of SUNLIGHT_ROWS rows of SUNLIGHT_ANGLES texels of 4 bands. A row stands
   * where the ground's horizon is j / (SUNLIGHT_HEIGHTS − 1) as far away as from the top of the air; the last, at the eye.
   */
  readonly depth: Float32Array;
  /** The edge of the shadow: how far under the geometric horizon the last of the disc is seen, radians. The largest of
   *  all heights and bands. */
  readonly dip: number;
}

/** Thickness of a shell at a height, km. */
const shellAt = (z: number) => (z < 4 ? 1 / 16 : z < 12 ? 1 / 8 : z < 60 ? 1 / 4 : 1);

/** `radiusKm`: from the Earth's centre to where the profile begins; `eyeKm`: the eye above it. */
export function sunlightTable(
  profile: AtmosphereProfile,
  { rayleigh, aerosol, ozone }: BandCoefficients,
  radiusKm: number,
  eyeKm: number,
): Sunlight {
  const { topKm } = profile;
  // The shells' edges. Every row of the table stands on one. The haze of the free troposphere begins and ends between two
  // samples of the profile, and a ray that grazes it goes far along it: these samples are edges too.
  const farthest = Math.sqrt((2 * radiusKm + topKm) * topKm),
    rows = Array.from({ length: SUNLIGHT_HEIGHTS }, (_, i) => {
      const away = (farthest * i) / (SUNLIGHT_HEIGHTS - 1);
      return away ** 2 / (Math.hypot(radiusKm, away) + radiusKm);
    }).concat(Math.min(eyeKm, topKm)),
    /** Where the geometric horizon is seen from a row, from the vertical. */
    horizon = rows.map((z) => 0.5 * Math.PI + Math.atan2(Math.sqrt((2 * radiusKm + z) * z), radiusKm)),
    steps = [FREE_TROPOSPHERE.bottomKm, FREE_TROPOSPHERE.topKm].flatMap((z) => {
      const i = Math.floor(Math.sqrt(z / topKm) * (PROFILE_SAMPLES - 1));
      return [i, i + 1].map((k) => topKm * (k / (PROFILE_SAMPLES - 1)) ** 2);
    }),
    heights = [0];
  for (const z of [...rows, ...steps].sort((a, b) => a - b)) {
    const below = heights.at(-1)!,
      parts = Math.ceil((z - below) / shellAt(below));
    for (let i = 1; i < parts; i++) heights.push(below + ((z - below) * i) / parts);
    if (parts) heights.push(z);
  }
  const shells = heights.length - 1,
    edgeOf = Int32Array.from(rows, (z) => heights.indexOf(z)),
    fromTop = rows.map((_, row) => row).sort((a, b) => edgeOf[b]! - edgeOf[a]!);
  const MIDDLE = AIR_REFRACTIVITY[6]!,
    q = Float64Array.from(heights, (z) => (radiusKm + z) * (1 + MIDDLE * constituentAt(profile, z, 0)));
  // With s = √((n r)² − p²): through a shell a ray goes dr/d(n r) · Δs, and it turns by `turn` · Δ atan(s / p).
  const turn = new Float64Array(shells),
    [air, haze, gas] = [0, 1, 2].map((c) =>
      Float64Array.from(turn, (_, i) => {
        const low = heights[i]!,
          high = heights[i + 1]!,
          middle = constituentAt(profile, 0.5 * (low + high), c),
          mean = (constituentAt(profile, low, c) + 4 * middle + constituentAt(profile, high, c)) / 6;
        return (mean * (high - low)) / (q[i + 1]! - q[i]!);
      }),
    ) as [Float64Array, Float64Array, Float64Array];
  for (let i = 0; i < shells; i++) {
    const stretch = (heights[i + 1]! - heights[i]!) / (q[i + 1]! - q[i]!);
    turn[i] = (stretch * (q[i]! + q[i + 1]!)) / (2 * radiusKm + heights[i]! + heights[i + 1]!) - 1;
  }

  // The rays, by a growing p: those that come down to the ground; those that come nearest to it on an edge or are
  // nearly level at a row.
  const invariant = Float64Array.from([
    ...Array.from({ length: STEEP }, (_, i) => q[0]! * Math.cos(0.5 * Math.PI * (1 - i / STEEP) ** 2.5)),
    ...[...q, ...Array.from(edgeOf).flatMap((edge) => NEARLY_LEVEL.map((angle) => q[edge]! * Math.cos(angle)))]
      .filter((p) => p >= q[0]!)
      .sort((a, b) => a - b),
  ]);
  const rays = invariant.length,
    levelAt = Int32Array.from(edgeOf, (edge) => invariant.indexOf(q[edge]!));
  // How far each has turned and what it has met from the top of the air down to a row, and down to its lowest point.
  const PARTS = 4,
    LOWEST = SUNLIGHT_ROWS,
    met = new Float64Array(rays * (SUNLIGHT_ROWS + 1) * PARTS);
  for (let ray = 0, last = 0; ray < rays; ray++) {
    const p = invariant[ray]!;
    // The shell its lowest point is in, or the lowest shell.
    while (last < shells && q[last + 1]! <= p) last++;
    let s = Math.sqrt((q[shells]! - p) * (q[shells]! + p)),
      angle = Math.atan2(s, p),
      passed = 0;
    let bend = 0,
      a = 0,
      h = 0,
      g = 0;
    const note = (where: number) => {
      const at = (ray * (SUNLIGHT_ROWS + 1) + where) * PARTS;
      met[at] = bend;
      met[at + 1] = a;
      met[at + 2] = h;
      met[at + 3] = g;
    };
    const arrive = (edge: number) => {
      while (passed < SUNLIGHT_ROWS && edgeOf[fromTop[passed]!] === edge) note(fromTop[passed++]!);
    };
    arrive(shells);
    for (let i = shells - 1; i >= last; i--) {
      const below = Math.sqrt(Math.max(0, (q[i]! - p) * (q[i]! + p))),
        under = Math.atan2(below, p),
        way = s - below;
      bend += turn[i]! * (angle - under);
      a += air[i]! * way;
      h += haze[i]! * way;
      g += gas[i]! * way;
      s = below;
      angle = under;
      arrive(i);
    }
    note(LOWEST);
  }
  /** Of what a ray has met before it comes to a row. One that has passed its lowest point (`rises`) has met the air below
   *  the row on both sides of it. */
  const total = (ray: number, row: number, part: number, rises: boolean) => {
    const at = met[(ray * (SUNLIGHT_ROWS + 1) + row) * PARTS + part]!;
    return rises ? 2 * met[(ray * (SUNLIGHT_ROWS + 1) + LOWEST) * PARTS + part]! - at : at;
  };

  const dispersion = AIR_REFRACTIVITY.map((n) => n / MIDDLE);
  let dip = 0;
  for (let row = 0; row < SUNLIGHT_ROWS; row++) {
    // The ray that grazes the ground is the first that does not come down to it.
    const here = q[edgeOf[row]!]!,
      seen = Math.PI - Math.atan2(q[0]!, Math.sqrt((here - q[0]!) * (here + q[0]!))),
      bend = total(STEEP, row, 0, true);
    for (const ratio of dispersion) dip = Math.max(dip, seen + ratio * bend - horizon[row]! + DISC);
  }

  // The mean of the light over the disc, by parts: that of its running sum over the angle, by the slope of the chord of
  // the disc. For it the zeros of a Chebyshev polynomial are the best places, and it needs no light on either side of the
  // shadow's edge.
  const across = Float64Array.from({ length: ACROSS }, (_, i) => -Math.cos(((i + 0.5) * Math.PI) / ACROSS)),
    weight = across.map((y) => (-2 * y) / (ACROSS * DISC));
  const angles = Float64Array.from({ length: SUNLIGHT_ANGLES }, (_, i) => {
    const x = i / (SUNLIGHT_ANGLES - 1);
    return 2 * Math.atan((SUNLIGHT_CROWD * x) / (1 + SUNLIGHT_CROWD / SUNLIGHT_SPAN - x));
  });
  const depth = new Float32Array(SUNLIGHT_ANGLES * SUNLIGHT_ROWS * BAND_COUNT).fill(DARK);
  // Of all rays through a row, from the zenith down to the one that grazes the ground: seen angle, bending, ln of what of
  // the light is left by the spreading, the columns. Then in a band: its true place, ln of the light and the light, the
  // running sum.
  const most = 2 * rays,
    array = () => new Float64Array(most),
    [seen, bends, spread, ofAir, ofHaze, ofGas] = [array(), array(), array(), array(), array(), array()],
    [placed, power, lit, sum] = [array(), array(), array(), array()],
    near = new Int32Array(ACROSS);
  for (let row = 0; row < SUNLIGHT_ROWS; row++) {
    const here = q[edgeOf[row]!]!,
      n = here / (radiusKm + rows[row]!),
      level = levelAt[row]!,
      count = 2 * level - STEEP + 1,
      edge = horizon[row]! + dip;
    for (let k = 0; k < count; k++) {
      const rises = k > level,
        ray = rises ? 2 * level - k : k,
        p = invariant[ray]!,
        s = Math.sqrt(Math.max(0, (here - p) * (here + p)));
      seen[k] = Math.atan2(p, rises ? -s : s);
      bends[k] = total(ray, row, 0, rises);
      spread[k] = Math.log(k ? (n * n * Math.sin(seen[k]!)) / Math.sin(seen[k]! + bends[k]!) : n);
      ofAir[k] = total(ray, row, 1, rises);
      ofHaze[k] = total(ray, row, 2, rises);
      ofGas[k] = total(ray, row, 3, rises);
    }
    for (let band = 0; band < BAND_COUNT; band++) {
      const byAir = rayleigh[band]!,
        byHaze = aerosol[band]!,
        byGas = ozone[band]!,
        ratio = dispersion[band]!;
      // The light of all rays beyond each, from the shadow's edge upwards, where it begins with nothing. Between two rays
      // ln of the light runs in a straight line: at 1° blue light falls by a third from one to the next.
      let beyond = 0;
      for (let k = count - 1; k >= 0; k--) {
        const exponent = spread[k]! - byAir * ofAir[k]! - byHaze * ofHaze[k]! - byGas * ofGas[k]!,
          light = Math.exp(exponent);
        placed[k] = seen[k]! + ratio * bends[k]!;
        power[k] = exponent;
        lit[k] = light;
        if (k < count - 1) {
          const rise = exponent - power[k + 1]!;
          beyond +=
            (seen[k + 1]! - seen[k]!) * (Math.abs(rise) < 1e-4 ? light : (light - lit[k + 1]!) / rise);
        }
        sum[k] = beyond;
      }
      near.fill(count - 1);
      const texel = ((band >> 2) * SUNLIGHT_ROWS + row) * SUNLIGHT_ANGLES;
      for (let i = 0; i < SUNLIGHT_ANGLES; i++) {
        const angle = Math.max(LEAST_ANGLE, edge - angles[i]!);
        let light = 0;
        for (let c = 0; c < ACROSS; c++) {
          const at = angle + DISC * across[c]!;
          let k = near[c]!;
          while (k > 0 && placed[k]! > at) k--;
          near[c] = k;
          // Beyond the last ray there is only the ground.
          if (k === count - 1) break;
          const part = (at - placed[k]!) / (placed[k + 1]! - placed[k]!),
            fall = power[k + 1]! - power[k]!,
            gone = lit[k + 1]! - lit[k]!;
          // The share of the light between the two rays that is beyond this place.
          const share =
            Math.abs(fall) < 1e-4 || gone === 0 ? 1 - part : (lit[k + 1]! - Math.exp(power[k]! + fall * part)) / gone;
          light += weight[c]! * (sum[k + 1]! + (sum[k]! - sum[k + 1]!) * share);
        }
        if (light > 0) depth[4 * (texel + i) + (band & 3)] = Math.min(DARK, -Math.log(light));
      }
    }
  }
  return { depth, dip };
}
