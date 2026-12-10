// Lunar photometry. The level comes from the ROLO model of Kieffer & Stone (2005, AJ 129, 2887), model 311g,
// table 4, with the printed (negative) sign of d2 (as corrected in ReflexWorld N3-R); the spatial pattern comes
// from the LRO albedo map. The disc shader uses L = E · k · a · μ₀/(μ₀ + μ) (Lommel–Seeliger); here k is chosen so
// that the disc integral equals the ROLO disk-equivalent reflectance: E_moon = A · α² · E_sun at the Moon.
import { MOON_RADIUS_KM } from '../astro/bodies.ts';
import { cross, dot, mul, norm, scale, sub, unit, type Mat3, type Vec3 } from '../astro/vec.ts';
import { BAND_CENTRE_NM } from './spectralData.ts';
import { earthGeometricAlbedo } from './sources.ts';

const DEG = Math.PI / 180;
const ROLO_MIN = 1.55 * DEG, ROLO_MAX = 97 * DEG;
// λ (nm), a0 a1 a2 a3, b1 b2 b3, d1 d2 d3
const BANDS = [
  [414.4, -2.43367, -1.72184, 0.436, -0.22675, 0.03474, 0.01188, -0.00422, 0.35558, -0.03247, -0.00503],
  [553.8, -2.12504, -1.6597, 0.38409, -0.20655, 0.04052, 0.01009, -0.00388, 0.37206, -0.10745, 0.00347],
  [665.1, -1.88914, -1.58096, 0.30477, -0.17908, 0.04415, 0.00983, -0.00389, 0.37141, -0.13514, 0.01248],
] as const;

/** Disc-integrated Lommel–Seeliger phase curve of a uniform sphere (normalized to 1 at opposition). */
export function lommelSeeligerPhase(g: number) {
  if (g <= 0) return 1;
  if (g >= Math.PI) return 0;
  const c = Math.cos(g / 2), c2 = c * c, s2 = Math.sin(g / 2) ** 2;
  if (c < 0.03) return 2 * c2 * (1 / 3 + c2 * (1 / 15 + c2 / 35));
  return 1 - (s2 / c) * Math.log(1 / Math.tan(g / 4));
}

/** ROLO ln A in the three representative bands; g and Φ (selenographic solar longitude) in radians, θ, φ in degrees. */
function roloLn(g: number, phi: number, thetaDeg: number, phiDeg: number): number[] {
  const gd = g / DEG;
  const libration = (0.00034115 + 0.00095906 * phi) * thetaDeg + (-0.0013425 + 0.00066229 * phi) * phiDeg;
  return BANDS.map(([, a0, a1, a2, a3, b1, b2, b3, d1, d2, d3]) =>
    a0 + g * (a1 + g * (a2 + g * a3)) + phi * (b1 + phi * phi * (b2 + phi * phi * b3)) + libration
    + d1 * Math.exp(-gd / 4.06054) + d2 * Math.exp(-gd / 12.8802) + d3 * Math.cos((gd + 30.5858) / 16.7498));
}

/** The observed lunar phase curve in V magnitudes (Allen, after Lane & Irvine 1973), phase in degrees. */
const allenPhase = (deg: number) => 0.026 * deg + 4e-9 * deg ** 4;

/**
 * Disk-equivalent reflectance per band: ROLO inside its fitted range 1.55–97°. Toward opposition it is held with the
 * Lommel–Seeliger curve; past 97° (crescents) it follows the observed phase curve, which falls much faster than a
 * smooth Lommel–Seeliger sphere because of the shadows of a rough surface.
 */
export function lunarReflectance(g: number, phi: number, thetaDeg: number, phiDeg: number): number[] {
  const gc = Math.min(ROLO_MAX, Math.max(ROLO_MIN, g));
  const ln = roloLn(gc, phi, thetaDeg, phiDeg);
  const hold = g > ROLO_MAX
    ? 10 ** (-0.4 * (allenPhase(g / DEG) - allenPhase(ROLO_MAX / DEG)))
    : lommelSeeligerPhase(g) / lommelSeeligerPhase(gc);
  return BAND_CENTRE_NM.map((nm) => {
    // ln A piecewise-linear in λ through the three bands; the end slopes extend to 392.5 and 767.5 nm.
    const xs = BANDS.map((b) => b[0]);
    const i = nm < xs[1]! ? 0 : 1;
    const f = (nm - xs[i]!) / (xs[i + 1]! - xs[i]!);
    return Math.exp(ln[i]! * (1 - f) + ln[i + 1]! * f) * hold;
  });
}

export interface AlbedoMap { readonly width: number; readonly height: number; readonly luminance: Float32Array }

export interface LunarGeometry {
  /** Unit vector observer → Moon, ENU. */
  readonly direction: Vec3;
  /** Unit vector Moon → Sun, ENU. */
  readonly toSun: Vec3;
  readonly enuToMoon: Mat3;
  readonly phaseAngle: number;
  readonly sunMoonDistanceAu: number;
  readonly earthSunDistanceAu: number;
  /** Earth seen from the Moon. */
  readonly earthPhaseAngle: number;
  readonly earthMoonDistanceKm: number;
}

function sampleAlbedo(map: AlbedoMap, body: Vec3) {
  const u = 0.5 + Math.atan2(body[1], body[0]) / (2 * Math.PI);
  const v = 0.5 - Math.asin(Math.max(-1, Math.min(1, body[2]))) / Math.PI;
  const x = Math.min(map.width - 1, Math.max(0, Math.floor(u * map.width)));
  const y = Math.min(map.height - 1, Math.max(0, Math.floor(v * map.height)));
  return map.luminance[y * map.width + x]!;
}

export interface LunarPhotometry {
  readonly kSun: number[];
  readonly kEarth: number[];
  /** Irradiance at the Moon from the sunlit Earth, W m^-2 nm^-1, relative to the solar irradiance at the observer. */
  readonly earthshineRelative: number[];
  readonly reflectance: number[];
}

export function lunarPhotometry(geometry: LunarGeometry, map: AlbedoMap): LunarPhotometry {
  const c = geometry.direction;
  // Basis of the projected disc, ⟂ c.
  const e1 = unit(cross(Math.abs(c[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], c));
  const e2 = cross(c, e1);
  let integralSun = 0, integralEarth = 0;
  const n = 96, dA = (2 / n) ** 2;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = -1 + (i + 0.5) * (2 / n), y = -1 + (j + 0.5) * (2 / n);
      const r2 = x * x + y * y;
      if (r2 >= 1) continue;
      const mu = Math.sqrt(1 - r2);
      const normal = sub([x * e1[0] + y * e2[0], x * e1[1] + y * e2[1], x * e1[2] + y * e2[2]], scale(c, mu));
      const a = sampleAlbedo(map, mul(geometry.enuToMoon, normal));
      const mu0 = dot(normal, geometry.toSun);
      if (mu0 > 0) integralSun += (a * mu0) / (mu0 + mu) * dA;
      integralEarth += 0.5 * a * dA;
    }
  // Selenographic coordinates of the observer (libration) and of the sub-solar point.
  const toObserver = mul(geometry.enuToMoon, scale(c, -1));
  const sunBody = mul(geometry.enuToMoon, geometry.toSun);
  const thetaDeg = Math.asin(toObserver[2] / norm(toObserver)) / DEG;
  const phiDeg = Math.atan2(toObserver[1], toObserver[0]) / DEG;
  const solarLongitude = Math.atan2(sunBody[1], sunBody[0]);
  const reflectance = lunarReflectance(geometry.phaseAngle, solarLongitude, thetaDeg, phiDeg);
  const sunScale = (geometry.earthSunDistanceAu / geometry.sunMoonDistanceAu) ** 2;
  const kSun = reflectance.map((A) => (integralSun > 0 ? (A * sunScale) / integralSun : 0));
  // Earthshine is seen from almost the direction of its source: the opposition reflectance applies.
  const opposition = lunarReflectance(ROLO_MIN, solarLongitude, thetaDeg, phiDeg);
  const kEarth = opposition.map((A) => A / integralEarth);
  // Earth as a Lambert sphere of geometric albedo p: E = E_sun · p · (R_E / d)² · Φ_L(α).
  const alpha = geometry.earthPhaseAngle;
  const lambert = (Math.sin(alpha) + (Math.PI - alpha) * Math.cos(alpha)) / Math.PI;
  const earthshineRelative = earthGeometricAlbedo.map((p) => p * (6371.0 / geometry.earthMoonDistanceKm) ** 2 * lambert);
  return { kSun, kEarth, earthshineRelative, reflectance };
}

export { MOON_RADIUS_KM };
