// The Earth's shadow on the Moon (moon.eclipseShadow, spec/semantics.ts): the share S_b of the Sun's limb-darkened
// flux in band b that reaches a point of the Moon past the solid Earth. The Earth's atmosphere is not here.
//
// Seen from the point, the WGS84 Earth is an ellipse. It is replaced by the circle with the ellipse's radius toward
// the Sun's centre: the part of the limb in front of the Sun is what matters, and its tilt across the Sun cancels to
// first order because the solar disc is symmetric about the line of the two centres. Every circle of constant μ on
// the Sun is then cut by that circle in closed form, and the disc is integrated in μ on the pieces between the radii
// where the Earth's limb touches a circle, as the reference (spec/eclipse.ts) does with its rays.
import { WGS84_A_KM, WGS84_F } from '../astro/earth.ts';
import { SUN_RADIUS_KM } from '../astro/bodies.ts';
import type { Vec3 } from '../astro/vec.ts';
import { limbDarkening } from './sources.ts';
import { BAND_CENTRE_NM, BAND_COUNT } from './spectralData.ts';

/** The occulting Earth: an ellipsoid of revolution about its pole. */
export interface Occulter {
  readonly equatorialKm: number;
  readonly polarKm: number;
}
/** The solid Earth. Tests may compare under another convention (the Danjon rule of the NASA Canon); the sky may not. */
export const SOLID_EARTH: Occulter = { equatorialKm: WGS84_A_KM, polarKm: WGS84_A_KM * (1 - WGS84_F) };
/** Gauss–Legendre nodes and weights on [0, 1], per piece of the disc. */
const NODES = 8;
const GL_X: number[] = [],
  GL_W: number[] = [];
for (let i = 1; i <= NODES; i++) {
  let z = Math.cos((Math.PI * (i - 0.25)) / (NODES + 0.5)),
    dp = 0;
  for (let k = 0; k < 50; k++) {
    let p0 = 1,
      p1 = z;
    for (let l = 2; l <= NODES; l++) [p0, p1] = [p1, ((2 * l - 1) * z * p1 - (l - 1) * p0) / l];
    dp = (NODES * (z * p1 - p0)) / (z * z - 1);
    const dz = p1 / dp;
    z -= dz;
    if (Math.abs(dz) < 1e-16) break;
  }
  GL_X.push((1 - z) / 2);
  GL_W.push(1 / ((1 - z * z) * dp * dp));
}

/** Limb darkening I_b(μ) / I_b(1) on a grid of μ, band-major, for linear interpolation (error below 1e-7). */
const STEPS = 1024;
const LIMB = new Float64Array((STEPS + 1) * BAND_COUNT);
for (let b = 0; b < BAND_COUNT; b++)
  for (let i = 0; i <= STEPS; i++) LIMB[b * (STEPS + 1) + i] = limbDarkening(BAND_CENTRE_NM[b]!, i / STEPS);

/** ∫ I_b(μ) μ dμ over the whole disc, per band (the 2π cancels). */
const FULL = Array.from({ length: BAND_COUNT }, (_, b) => {
  let sum = 0;
  const n = 4096;
  for (let i = 0; i < n; i++) {
    const mu = (i + 0.5) / n;
    sum += (limbDarkening(BAND_CENTRE_NM[b]!, mu) * mu) / n;
  }
  return sum;
});

/** The geometry of the shadow at the instant of a lunar point, relative to the Moon's centre, km, one set of axes. */
export interface ShadowState {
  /** The Earth's centre when the light passes it. */
  readonly earth: Vec3;
  /** The Sun's centre when the light left it. */
  readonly sun: Vec3;
  /** The Earth's rotation axis, unit. */
  readonly pole: Vec3;
}

/** The three angles that decide the shadow at a point: radii of the Sun and of the Earth's limb, and their distance. */
export interface ShadowAngles {
  sun: number;
  earth: number;
  separation: number;
}

/** Angles at a point `p` (relative to the Moon's centre, on the axes of `s`). Writes into `out`. */
export function shadowAngles(s: ShadowState, p: Vec3, out: ShadowAngles, occulter = SOLID_EARTH): ShadowAngles {
  const A = occulter.equatorialKm,
    B = occulter.polarKm;
  const ex = s.earth[0] - p[0],
    ey = s.earth[1] - p[1],
    ez = s.earth[2] - p[2];
  const sx = s.sun[0] - p[0],
    sy = s.sun[1] - p[1],
    sz = s.sun[2] - p[2];
  const le = Math.sqrt(ex * ex + ey * ey + ez * ez),
    ls = Math.sqrt(sx * sx + sy * sy + sz * sz);
  const ux = ex / le,
    uy = ey / le,
    uz = ez / le;
  const c = (ux * sx + uy * sy + uz * sz) / ls;
  // The direction from the Earth's centre toward the Sun's, in the plane of the sky seen from the point.
  let wx = sx / ls - c * ux,
    wy = sy / ls - c * uy,
    wz = sz / ls - c * uz;
  const wl = Math.sqrt(wx * wx + wy * wy + wz * wz);
  const sine = Math.min(1, wl);
  out.separation = Math.atan2(sine, c);
  // The silhouette is the ellipse with semi-axes a (across the projected pole) and √(a² cos² i + b² sin² i) along it,
  // i the angle between the pole and the line of sight. Its radius toward w:
  const pc = s.pole[0] * ux + s.pole[1] * uy + s.pole[2] * uz;
  const along = Math.sqrt(A * A * pc * pc + B * B * (1 - pc * pc));
  let radius = A;
  if (wl > 1e-15) {
    wx /= wl;
    wy /= wl;
    wz /= wl;
    // Cosine between w and the projected pole.
    const qx = s.pole[0] - pc * ux,
      qy = s.pole[1] - pc * uy,
      qz = s.pole[2] - pc * uz;
    const ql = Math.sqrt(qx * qx + qy * qy + qz * qz);
    if (ql > 1e-15) {
      const cosPsi = (wx * qx + wy * qy + wz * qz) / ql;
      radius = (A * along) / Math.sqrt(A * A * cosPsi ** 2 + along ** 2 * (1 - cosPsi ** 2));
    }
  }
  out.earth = Math.asin(Math.min(1, radius / le));
  out.sun = Math.asin(Math.min(1, SUN_RADIUS_KM / ls));
  return out;
}

/**
 * The same at the origin of `s`, for a point as near the Earth as it likes, such as a spacecraft. The silhouette above is
 * that seen from infinity: good at the Moon, but 400 km up it has the limb up to 0.45° too low, which is 7 s of flight.
 * Here the limb is where a ray in the plane of both centres touches the ellipsoid. Stretched along the pole by A / B that
 * is a sphere and rays stay straight, so the tangent of the angle is a root of a quadratic.
 */
export function nearShadowAngles(s: ShadowState, out: ShadowAngles, occulter = SOLID_EARTH): ShadowAngles {
  const A = occulter.equatorialKm,
    stretch = (A / occulter.polarKm) ** 2 - 1;
  const { earth, sun, pole } = s;
  const le = Math.hypot(earth[0], earth[1], earth[2]),
    ls = Math.hypot(sun[0], sun[1], sun[2]);
  const ux = earth[0] / le,
    uy = earth[1] / le,
    uz = earth[2] / le;
  const cos = (ux * sun[0] + uy * sun[1] + uz * sun[2]) / ls;
  // From the Earth's centre toward the Sun's, in the plane of the sky.
  const wx = sun[0] / ls - cos * ux,
    wy = sun[1] / ls - cos * uy,
    wz = sun[2] / ls - cos * uz;
  const sin = Math.hypot(wx, wy, wz);
  out.separation = Math.atan2(sin, cos);
  out.sun = Math.asin(Math.min(1, SUN_RADIUS_KM / ls));
  const pu = pole[0] * ux + pole[1] * uy + pole[2] * uz,
    pw = sin > 1e-15 ? (pole[0] * wx + pole[1] * wy + pole[2] * wz) / sin : 0;
  // The ray cos θ u + sin θ w touches where a tan² θ + 2 b tan θ + c = 0. Outside the Earth a < 0 < c.
  const a = A * A * (1 + stretch * pw * pw) - le * le * (1 + stretch * (pu * pu + pw * pw)),
    b = A * A * stretch * pu * pw,
    c = A * A * (1 + stretch * pu * pu);
  out.earth = Math.atan2(b + Math.sqrt(b * b - a * c), -a);
  return out;
}

const reachAngles: ShadowAngles = { sun: 0, earth: 0, separation: 0 };
const CENTRE: Vec3 = [0, 0, 0];

/**
 * Whether any point of a body of `radiusKm` about the origin of `s` may be in the penumbra. Seen from a point of its
 * surface, the Earth and the Sun move by at most R/d from where they are seen from the centre, and the Earth's
 * radius by A R / d²: past that margin the whole body is in full sunlight.
 */
export function shadowReaches(s: ShadowState, radiusKm: number, occulter = SOLID_EARTH): boolean {
  const a = shadowAngles(s, CENTRE, reachAngles, occulter);
  const e = Math.hypot(s.earth[0], s.earth[1], s.earth[2]),
    d = Math.hypot(s.sun[0], s.sun[1], s.sun[2]);
  const reach = 1.01 * (radiusKm / e + radiusKm / d + (occulter.equatorialKm * radiusKm) / (e * e));
  return a.separation - a.sun - a.earth <= reach;
}

/** Share of the circle at angular radius r about the Sun's centre that lies inside the Earth's limb. */
function cut(r: number, a: ShadowAngles): number {
  const d = a.separation,
    e = a.earth;
  if (r <= 0) return d < e ? 1 : 0;
  // Spherical law of cosines: a point at r from the Sun's centre and angle φ from the Earth's direction lies inside
  // when its distance to the Earth's centre is below e.
  const c = (Math.cos(e) - Math.cos(r) * Math.cos(d)) / (Math.sin(r) * Math.sin(d));
  if (c >= 1) return 0;
  if (c <= -1) return 1;
  return Math.acos(c) / Math.PI;
}

const breaks = new Float64Array(4);
const lost = new Float64Array(BAND_COUNT);

/** S_b at a point with these angles, into `out` (16 values). Returns whether any light is lost. Allocates nothing. */
export function shadowInto(a: ShadowAngles, out: { [band: number]: number }): boolean {
  const { sun, earth, separation } = a;
  for (let b = 0; b < BAND_COUNT; b++) out[b] = 1;
  if (separation >= sun + earth) return false;
  if (separation + sun <= earth) {
    for (let b = 0; b < BAND_COUNT; b++) out[b] = 0;
    return true;
  }
  // Kinks in x = r / ρ where a circle touches the limb; μ = √(1 − x²) on the Sun.
  const sinSun = Math.sin(sun);
  let count = 0;
  breaks[count++] = 0;
  for (let k = 0; k < 2; k++) {
    const x = (k ? Math.sin(separation + earth) : Math.sin(Math.abs(separation - earth))) / sinSun;
    if (x > 0 && x < 1) breaks[count++] = Math.sqrt(1 - x * x);
  }
  breaks[count++] = 1;
  // At most two kinks between 0 and 1: order them in place.
  if (count === 4 && breaks[1]! > breaks[2]!) {
    const first = breaks[2]!;
    breaks[2] = breaks[1]!;
    breaks[1] = first;
  }
  lost.fill(0);
  for (let j = 0; j + 1 < count; j++) {
    const lo = breaks[j]!,
      hi = breaks[j + 1]!;
    if (hi <= lo) continue;
    for (let i = 0; i < NODES; i++) {
      const u = GL_X[i]!;
      const mu = lo + ((hi - lo) * (1 - Math.cos(Math.PI * u))) / 2;
      const dmu = ((hi - lo) * Math.PI * Math.sin(Math.PI * u)) / 2;
      const x = Math.sqrt(1 - mu * mu);
      const share = cut(Math.asin(x * sinSun), a);
      if (share === 0) continue;
      // dΩ ∝ μ dμ / cos θ; cos θ differs from 1 by 1e-5 and enters the share and the whole alike.
      const w = GL_W[i]! * dmu * mu * share;
      const g = mu * STEPS,
        k = Math.min(STEPS - 1, Math.floor(g)),
        f = g - k;
      for (let b = 0; b < BAND_COUNT; b++) {
        const row = b * (STEPS + 1) + k;
        lost[b]! += w * (LIMB[row]! * (1 - f) + LIMB[row + 1]! * f);
      }
    }
  }
  for (let b = 0; b < BAND_COUNT; b++) out[b] = Math.min(1, Math.max(0, 1 - lost[b]! / FULL[b]!));
  return true;
}

/** Nodes of the table the lunar disc on the GPU interpolates (scene.wgsl eclipseShadow). */
export const SHADOW_NODES = 128;
const node: ShadowAngles = { sun: 0, earth: 0, separation: 0 };
const nodeShade = new Float64Array(BAND_COUNT);

/**
 * S_b tabulated in d = (separation − earth) / sun, how far the Sun's centre lies outside the Earth's limb in solar
 * radii, at d = −cos(π i / (N − 1)), 16 bands per node from `offset`. The nodes crowd toward the contacts d = ±1,
 * where S goes as |1 ∓ d|^1.5, and S is smooth in i. Made for the radii of `a`: across the Moon they change by
 * less than 1 %, and a point reads the table at its own d.
 */
export function shadowTableInto(a: ShadowAngles, out: Float32Array, offset = 0): Float32Array {
  node.sun = a.sun;
  node.earth = a.earth;
  for (let i = 0; i < SHADOW_NODES; i++) {
    node.separation = Math.max(0, a.earth - a.sun * Math.cos((Math.PI * i) / (SHADOW_NODES - 1)));
    shadowInto(node, nodeShade);
    for (let b = 0; b < BAND_COUNT; b++) out[offset + i * BAND_COUNT + b] = nodeShade[b]!;
  }
  return out;
}

/** S_b at a point with angles `a`, read from a table as scene.wgsl eclipseShadow reads it. For the checks. */
export function shadowFromTable(table: Float32Array, a: ShadowAngles, out: { [band: number]: number }, offset = 0) {
  const d = (a.separation - a.earth) / a.sun;
  if (d >= 1 || d <= -1) {
    for (let b = 0; b < BAND_COUNT; b++) out[b] = d >= 1 ? 1 : 0;
    return out;
  }
  const u = (Math.acos(-d) / Math.PI) * (SHADOW_NODES - 1);
  const i = Math.min(Math.floor(u), SHADOW_NODES - 2),
    f = u - i;
  for (let b = 0; b < BAND_COUNT; b++) {
    const lo = table[offset + i * BAND_COUNT + b]!,
      hi = table[offset + (i + 1) * BAND_COUNT + b]!;
    out[b] = lo + (hi - lo) * f;
  }
  return out;
}
