// Astronomical refraction by ray integration through the model atmosphere, in float64.
//
// In a spherically stratified medium n(r)·r·cos(h) = k along the ray (Bouguer). The bending between the observer
// and space is R = ∫ k (−dn/dr) / (n √(n²r² − k²)) dr. With s = √(n²r² − k²) the integrable singularity at the
// horizon disappears: dr = s ds / (n r (n + r dn/dr)), so R = ∫ k (−dn/dr) / (n² r (n + r dn/dr)) ds.
// Below the observer's astronomical horizon the ray first descends to its perigee (n r = k) and then rises, so the
// lower leg counts twice. A ray whose perigee lies under the ground never reaches space.
//
// Dispersion: refractivity scales with wavelength almost uniformly with altitude, so R(λ) = R(λ₀)·N(λ)/N(λ₀).
import { atmosphereProfile, type AtmosphereSettings } from './atmosphere.ts';
import { AIR_REFRACTIVITY } from './spectralData.ts';

/** Reference band for the stored table: 542.5 nm (band 6), the photopic peak. */
export const REFRACTION_REFERENCE_BAND = 6;
/** Apparent elevations covered: the table spans [MIN, 90°] in a square-root spacing dense at the horizon. */
export const REFRACTION_SAMPLES = 1024;
export const REFRACTION_MIN_ELEVATION = (-6 * Math.PI) / 180;

export interface RefractionTable {
  /** Apparent elevation (rad) at each sample. */
  readonly apparent: Float64Array;
  /** Refraction at the reference band (rad): true = apparent − R. NaN where the ray meets the ground. */
  readonly refraction: Float64Array;
  /** Lowest apparent elevation whose ray reaches space (rad). */
  readonly horizonApparent: number;
  /** Map an apparent elevation to the refraction at the reference band (linear interpolation). */
  readonly at: (apparentElevation: number) => number;
  /** Inverse: apparent elevation of a source at a true (airless) elevation; NaN below the visible horizon. */
  readonly apparentOf: (trueElevation: number) => number;
}

/** Sample coordinate x ∈ [0, 1] ↔ elevation; x² spacing about the horizon gives fine steps where R varies fastest. */
export function refractionElevation(x: number): number {
  const top = Math.PI / 2,
    bottom = REFRACTION_MIN_ELEVATION;
  // Split at 0: x0 is where elevation 0 falls.
  const x0 = Math.sqrt(-bottom) / (Math.sqrt(-bottom) + Math.sqrt(top));
  return x < x0 ? -(((x0 - x) / x0) ** 2) * -bottom : ((x - x0) / (1 - x0)) ** 2 * top;
}
export function refractionCoordinate(elevation: number): number {
  const top = Math.PI / 2,
    bottom = REFRACTION_MIN_ELEVATION;
  const x0 = Math.sqrt(-bottom) / (Math.sqrt(-bottom) + Math.sqrt(top));
  const e = Math.min(top, Math.max(bottom, elevation));
  return e < 0 ? x0 - x0 * Math.sqrt(e / bottom) : x0 + (1 - x0) * Math.sqrt(e / top);
}

export function refractionTable(
  settings: AtmosphereSettings,
  earthRadiusKm: number,
  observerHeightKm: number,
  profile = atmosphereProfile(settings),
): RefractionTable {
  const N0 = AIR_REFRACTIVITY[REFRACTION_REFERENCE_BAND]!;
  // Radial grid, fine near the ground; n and dn/dr from the density profile.
  const steps = 6000;
  const rs = new Float64Array(steps + 1),
    ns = new Float64Array(steps + 1);
  const nr2 = new Float64Array(steps + 1),
    weight = new Float64Array(steps + 1);
  const ground = Math.max(0, Math.min(observerHeightKm, profile.topKm - 1));
  for (let i = 0; i <= steps; i++) {
    const z = profile.topKm * (i / steps) ** 2.5; // altitude above sea level
    rs[i] = earthRadiusKm + z;
    ns[i] = 1 + N0 * profile.densityRatioAt(z);
  }
  // Only s depends on the ray. Factor k out of the trapezoid and reuse the radial terms.
  const radialWeight = (r: number, n: number, dn: number) => -dn / (n * n * r * (n + r * dn));
  for (let i = 0; i <= steps; i++) {
    const a = Math.max(0, i - 1),
      b = Math.min(steps, i + 1);
    const r = rs[i]!,
      n = ns[i]!;
    nr2[i] = n * n * r * r;
    weight[i] = radialWeight(r, n, (ns[b]! - ns[a]!) / (rs[b]! - rs[a]!));
  }
  const r0 = earthRadiusKm + ground,
    n0 = 1 + N0 * profile.densityRatioAt(ground);
  const nAt = (r: number) => 1 + N0 * profile.densityRatioAt(Math.max(0, r - earthRadiusKm));

  /** Bending accumulated from radius `from` to the top, by trapezoid in s; the ray's invariant is k. */
  const leg = (k: number, from: number) => {
    const n = nAt(from),
      k2 = k * k;
    let total = 0,
      sPrev = Math.sqrt(Math.max(0, n * n * from * from - k2));
    let fPrev = radialWeight(from, n, (nAt(from + 1e-4) - n) / 1e-4);
    // Start at the first grid node above the observer or the perigee.
    let i = Math.floor(steps * ((from - earthRadiusKm) / profile.topKm) ** 0.4);
    while (rs[i]! <= from) i++;
    for (; i <= steps; i++) {
      const s = Math.sqrt(Math.max(0, nr2[i]! - k2));
      const f = weight[i]!;
      total += (f + fPrev) * (s - sPrev);
      sPrev = s;
      fPrev = f;
    }
    return 0.5 * k * total;
  };

  const apparent = new Float64Array(REFRACTION_SAMPLES),
    refraction = new Float64Array(REFRACTION_SAMPLES);
  for (let j = 0; j < REFRACTION_SAMPLES; j++) {
    const h = refractionElevation(j / (REFRACTION_SAMPLES - 1));
    apparent[j] = h;
    const k = n0 * r0 * Math.cos(h);
    if (h >= 0) {
      refraction[j] = leg(k, r0);
      continue;
    }
    // Perigee radius where n r = k, by bisection between the ground and the observer.
    let lo = earthRadiusKm,
      hi = r0;
    // The ray meets the ground.
    if (nAt(lo) * lo > k) {
      refraction[j] = NaN;
      continue;
    }
    for (let it = 0; it < 48; it++) {
      const mid = 0.5 * (lo + hi);
      if (nAt(mid) * mid < k) lo = mid;
      else hi = mid;
    }
    const perigee = hi;
    refraction[j] = 2 * leg(k, perigee) - leg(k, r0);
  }
  // The visible horizon is the ray grazing the ground: n(R)·R = n0·r0·cos h.
  const horizonApparent = -Math.acos(Math.min(1, (nAt(earthRadiusKm) * earthRadiusKm) / (n0 * r0)));

  return refractionLookup(apparent, refraction, horizonApparent);
}

/** The table's lookups over its samples: what a table computed elsewhere (src/physics/place.ts) is rebuilt from. */
export function refractionLookup(
  apparent: Float64Array,
  refraction: Float64Array,
  horizonApparent: number,
): RefractionTable {
  const at = (h: number) => {
    const x = refractionCoordinate(h) * (REFRACTION_SAMPLES - 1);
    const i = Math.min(REFRACTION_SAMPLES - 2, Math.max(0, Math.floor(x))),
      f = x - i;
    const a = refraction[i]!,
      b = refraction[i + 1]!;
    // At the visible horizon one neighbour is a ray into the ground: hold the last ray that reaches space.
    if (Number.isNaN(a)) return h < horizonApparent - 1e-12 ? NaN : b;
    if (Number.isNaN(b)) return a;
    return a * (1 - f) + b * f;
  };
  const horizonTrue = horizonApparent - at(horizonApparent);
  const airless = apparent.map((h, i) => h - refraction[i]!);
  const apparentOf = (trueElevation: number) => {
    if (trueElevation < horizonTrue) return NaN;
    if (trueElevation >= Math.PI / 2) return Math.PI / 2;
    // Search the monotone table once. NaNs below the horizon stay on the low side.
    let i = 0,
      j = airless.length - 1;
    while (j - i > 1) {
      const mid = (i + j) >>> 1;
      if (airless[mid]! >= trueElevation) j = mid;
      else i = mid;
    }
    const a = apparent[i]!,
      b = apparent[j]!;
    if (a * b >= 0 && a >= horizonApparent) {
      // Within one branch of refractionElevation the elevation is quadratic in cell
      // fraction f and R is linear. Solve delta = slope*f + curvature*f² stably.
      const curvature = Math.sign(a + b) * (Math.sqrt(Math.abs(b)) - Math.sqrt(Math.abs(a))) ** 2;
      const slope = airless[j]! - airless[i]! - curvature;
      const delta = trueElevation - airless[i]!;
      const f = (2 * delta) / (slope + Math.sqrt(slope * slope + 4 * curvature * delta));
      if (f >= 0 && f <= 1) return trueElevation + refraction[i]! * (1 - f) + refraction[j]! * f;
    }
    // The cell crossing zero and the clipped horizon have a different interpolation law.
    let lo = Math.max(a, horizonApparent),
      hi = b;
    for (let it = 0; it < 44; it++) {
      const mid = 0.5 * (lo + hi);
      if (mid - at(mid) < trueElevation) lo = mid;
      else hi = mid;
    }
    return 0.5 * (lo + hi);
  };
  return { apparent, refraction, horizonApparent, at, apparentOf };
}

/**
 * Refraction as a map of unit vectors. It keeps the azimuth, so for one observer the true direction of an apparent one
 * is (x·(1 + k), y·(1 + k), z + d), with k and d functions of z alone: no angle has to be formed per ray. Pairs (d, k)
 * at REFRACTION_MAP_SAMPLES even steps of sign(z)·√|z| from −REFRACTION_MAP_BELOW to 1, dense at the horizon. The small
 * differences are stored, not the direction, so that f32 and linear interpolation keep it to 0.1″ above 0°.
 */
export const REFRACTION_MAP_SAMPLES = 1024;
export const REFRACTION_MAP_BELOW = 0.3;
export function refractionMap(table: RefractionTable): Float32Array<ArrayBuffer> {
  const n = REFRACTION_MAP_SAMPLES,
    map = new Float32Array(2 * n);
  let reaches = true;
  for (let i = n - 1; i >= 0; i--) {
    const q = (i / (n - 1)) * (1 + REFRACTION_MAP_BELOW) - REFRACTION_MAP_BELOW,
      z = q * Math.abs(q),
      e = Math.asin(z);
    if (e < table.horizonApparent) {
      // The first sample under the horizon continues the line of the two above it, which the rays between them and the
      // horizon follow. No ray reaches the others.
      for (let c = 2 * i; c < 2 * i + 2; c++) map[c] = reaches ? 2 * map[c + 2]! - map[c + 4]! : map[c + 2]!;
      reaches = false;
      continue;
    }
    const r = table.at(e);
    const fall = -2 * Math.sin(r / 2) ** 2,
      cos = Math.sqrt(1 - z * z); // cos r − 1
    map[2 * i] = z * fall - cos * Math.sin(r);
    // cos(e − r) / cos e − 1. At the zenith both cosines vanish and the quotient keeps the value beside it.
    map[2 * i + 1] = fall + (z / cos) * Math.sin(r);
  }
  map[2 * n - 1] = map[2 * n - 3]!;
  return map;
}

/** Refraction in band b relative to the reference band. */
export const dispersionRatio = (band: number) => AIR_REFRACTIVITY[band]! / AIR_REFRACTIVITY[REFRACTION_REFERENCE_BAND]!;
