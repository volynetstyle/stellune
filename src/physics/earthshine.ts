// Earthshine as the Moon's surface receives it. The Earth is a source about 0.95° in radius around a point that is
// itself within 0.95° of the observer, so its light meets the Moon inside the opposition surge
// (moon.oppositionSurge), at a different phase angle for each point of the Earth's lit part. This module averages
// the surge over that source; the Moon's photometry receives only the effective irradiance.
import { dot, norm, scale, sub, type Vec3 } from '../astro/vec.ts';
import { earthGeometricAlbedo } from './sources.ts';

export const EARTH_MEAN_RADIUS_KM = 6371;

export interface EarthshineGeometry {
  /** Phase angle of the Earth seen from the Moon: 0 is a full Earth. */
  readonly phaseAngle: number;
  readonly distanceKm: number;
  /** The observer on the Earth's disc seen from the Moon, Earth radii: toward the Sun's side, and across it. */
  readonly sunward: number;
  readonly across: number;
}

/** From geocentric vectors in km on common axes. */
export function earthshineGeometry(moon: Vec3, sun: Vec3, observer: Vec3): EarthshineGeometry {
  const distanceKm = norm(moon);
  const m = scale(moon, 1 / distanceKm);
  const flat = (v: Vec3) => sub(v, scale(m, dot(v, m)));
  const s = flat(sun),
    o = flat(observer),
    side = norm(s);
  const sunward = side > 0 ? dot(o, s) / side : 0;
  return {
    phaseAngle: Math.atan2(side, dot(sun, m)),
    distanceKm,
    sunward: sunward / EARTH_MEAN_RADIUS_KM,
    across: Math.sqrt(Math.max(0, dot(o, o) - sunward * sunward)) / EARTH_MEAN_RADIUS_KM,
  };
}

/**
 * The lit, visible part of a Lambert sphere at phase angle p, weighted by its light: its centroid toward the Sun and
 * the second moment about that centroid, in radii and squared radii.
 */
export function lambertMoments(p: number): { centroid: number; spread: number } {
  const c = Math.cos(p),
    s = Math.sin(p),
    a = p - Math.PI / 2,
    b = Math.PI / 2;
  // In longitude f from the sub-observer meridian, the light is cos f · cos(f − p) on [a, b].
  const flux = ((Math.PI - p) * c + s) / 2;
  const first = (f: number) => -(Math.cos(3 * f - p) / 12 + Math.cos(f + p) / 4);
  const second = (f: number) => c * (f / 8 - Math.sin(4 * f) / 32) + (s * Math.sin(f) ** 4) / 4;
  const centroid = ((9 * Math.PI) / 32) * ((first(b) - first(a)) / flux);
  return { centroid, spread: 0.8 * ((second(b) - second(a)) / flux) + 0.2 - centroid * centroid };
}

// ln of the surge averaged over the Earth, relative to the Moon's reflectance at 1.55°. Rows: the r.m.s. distance M of
// the lit Earth from the observer, 0.3–2.1 Earth radii; columns: the Earth–Moon distance, 356 000, 381 500 and
// 407 000 km. A minimax fit to moon.oppositionSurge integrated over a uniform Lambert Earth: at most 0.76% off on
// states between the nodes, where 0.67% is the least any function of M and the distance can reach.
// The rule was fixed before the numbers: lab/moon-opposition/EARTHSHINE.md on the branch lab/eclipse-limb.
const M_MIN = 0.3,
  M_STEP = 0.225,
  D_MIN = 356_000,
  D_STEP = 25_500;
const LN_SURGE = [
  [0.16403, 0.169055, 0.154161],
  [0.10598, 0.108605, 0.115976],
  [0.083162, 0.088489, 0.093196],
  [0.059666, 0.066368, 0.072219],
  [0.03641, 0.041686, 0.052063],
  [0.014495, 0.024508, 0.032594],
  [-0.000842, 0.001921, 0.013235],
  [-0.007013, -0.006743, -0.006151],
  [0.044035, 0.043396, 0.042063],
] as const;
// The fit ends here: a thinner Earth has under 0.06% of the full Earth's light.
const PHASE_MAX = (170 * Math.PI) / 180;

/** Grey factor of the opposition surge on earthshine, relative to the Moon's reflectance at 1.55°. */
export function earthshineSurge({ phaseAngle, distanceKm, sunward, across }: EarthshineGeometry): number {
  const { centroid, spread } = lambertMoments(Math.min(PHASE_MAX, phaseAngle));
  const m = Math.sqrt((sunward - centroid) ** 2 + across * across + spread);
  const u = Math.min(LN_SURGE.length - 1, Math.max(0, (m - M_MIN) / M_STEP)),
    v = Math.min(2, Math.max(0, (distanceKm - D_MIN) / D_STEP));
  const i = Math.min(LN_SURGE.length - 2, Math.floor(u)),
    j = Math.min(1, Math.floor(v));
  const row = (r: readonly number[]) => r[j]! + (v - j) * (r[j + 1]! - r[j]!);
  const low = row(LN_SURGE[i]!);
  return Math.exp(low + (u - i) * (row(LN_SURGE[i + 1]!) - low));
}

// The Earth is no Lambert sphere: a gibbous one is fainter and a crescent brighter, by its clouds, haze and the glint of
// the oceans. Robinson (2025, arXiv:2507.22258, eq. 14) found that a Henyey–Greenstein function, 1 at full phase, follows
// its measured brightness over 400–700 nm with a reduced χ² of 0.96; a single night strays from it by 11 %.
const EARTH_G = 0.33;
/** Nights of earthshine reach this far. Beyond, the Earth keeps its apparent albedo and goes dark as a Lambert sphere. */
const EARTH_PHASE_MAX = (140 * Math.PI) / 180;
const lambertPhase = (a: number) => (Math.sin(a) + (Math.PI - a) * Math.cos(a)) / Math.PI;
const measuredPhase = (a: number) => ((1 - EARTH_G) ** 2 / (1 + EARTH_G ** 2 - 2 * EARTH_G * Math.cos(a))) ** 1.5;

/** The Earth's brightness at the phase angle a (radians), over that of a full Earth. */
export function earthPhase(a: number): number {
  return a <= EARTH_PHASE_MAX
    ? measuredPhase(a)
    : (measuredPhase(EARTH_PHASE_MAX) / lambertPhase(EARTH_PHASE_MAX)) * Math.max(0, lambertPhase(a));
}

/**
 * Earthshine at the Moon per band, relative to the solar irradiance at the Earth: a sphere of geometric albedo p,
 * E = E_sun · p · (R_E / d)² · Φ(α), times the surge. It lights a surface of reflectance held at 1.55°.
 */
export function effectiveEarthshine(geometry: EarthshineGeometry): number[] {
  const { phaseAngle, distanceKm } = geometry;
  const level = (EARTH_MEAN_RADIUS_KM / distanceKm) ** 2 * earthPhase(phaseAngle) * earthshineSurge(geometry);
  return earthGeometricAlbedo.map((p) => p * level);
}
