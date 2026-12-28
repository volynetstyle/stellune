// A body's visible surface as the points pass needs it: a spheroid seen from far away, its illumination or limb law,
// and zero or more spatial terms. Everything here is physical. No camera, pixel or field of view enters, so a zoom
// never evaluates it again.
//
// Let m be a point of the unit sphere that the body's axes stretch into the spheroid. The visible half projects to
// the unit disc (u, v) with w = √(1 − u² − v²), and its image is the linear map u·U + v·V of that disc. Light, limb
// and detail are functions of (u, v, w), which is why one kernel (src/render/shaders/surface.wgsl) serves every body.
import { cellPhase, cellsAt, CELL_FLOOR, FRAGMENT, type Cells } from './cells.ts';
import { cross, dot, mulInto, mulTransposeInto, norm, scaleInto, unit, type Mat3, type Vec3 } from '../astro/vec.ts';

/** amplitude · cos(k · m + phase + rate · days), k in radians per unit of m, body-fixed axes. k along the pole: zones. */
export interface Wave {
  readonly k: Vec3;
  readonly amplitude: number;
  readonly phase: number;
  readonly rate?: number;
}
/** A Gaussian spot of relative amplitude, centred on a body-fixed direction, with its east and north widths in m. */
export interface Spot {
  readonly centre: Vec3;
  readonly east: number;
  readonly north: number;
  readonly amplitude: number;
  /** Radians a day about the pole: the surface does not turn as one body. */
  readonly drift?: number;
}
/**
 * What a model declares beyond its shape. Terms multiply the illuminated or emitted radiance by 1 + Σ terms, and cells
 * multiply the result. Negative radiance is refused. `limb` replaces sunlight by emission: l₀ + l₁ w + l₂ w².
 * The variation is that of photopic Y. `response` gives what X, Y, Z and V′ make of it, one each where it is absent: a
 * change of temperature changes the colour with the brightness.
 */
export interface Surface {
  readonly id: string;
  readonly limb?: Vec3;
  readonly waves: readonly Wave[];
  readonly spots: readonly Spot[];
  readonly cells?: Cells;
  readonly response?: readonly [number, number, number, number];
}

/** A spot's centre at an instant, unit. */
export function spotCentre(t: Spot, days: number): Vec3 {
  const c = unit(t.centre),
    a = ((t.drift ?? 0) * days) % (2 * Math.PI);
  if (!a) return c;
  const s = Math.sin(a),
    k = Math.cos(a);
  return [k * c[0] - s * c[1], s * c[0] + k * c[1], c[2]];
}

/** What a spot adds at m, given its east and north. */
const spotAt = (t: Spot, m: Vec3, east: Vec3, north: Vec3) =>
  t.amplitude * Math.exp(-0.5 * ((dot(m, east) / t.east) ** 2 + (dot(m, north) / t.north) ** 2));

/** How far spots darken one place: their sum at each centre and halfway between two, where Gaussians pile up. */
export function spotDepth(spots: readonly Spot[], days: number) {
  const dark = spots
    .filter((t) => t.amplitude < 0)
    .map((t) => {
      const centre = spotCentre(t, days),
        across = cross([0, 0, 1], centre),
        l = norm(across);
      const east: Vec3 = l > 1e-9 ? [across[0] / l, across[1] / l, 0] : [1, 0, 0];
      return { t, centre, east, north: cross(centre, east) };
    });
  const at = (m: Vec3) =>
    dark.reduce(
      (sum, { t, centre, east, north }) => (dot(m, centre) <= 0 ? sum : sum - spotAt(t, m, east, north)),
      0,
    );
  let most = 0;
  for (const a of dark)
    for (const b of dark) {
      const m: Vec3 = [a.centre[0] + b.centre[0], a.centre[1] + b.centre[1], a.centre[2] + b.centre[2]],
        l = norm(m);
      if (l > 1e-6) most = Math.max(most, at([m[0] / l, m[1] / l, m[2] / l]));
    }
  return most;
}

/** How far spots may darken a surface before a channel goes negative under its waves and cells. */
export function darkestSpot(surface: Surface) {
  const most = Math.max(1, ...(surface.response ?? [])),
    cells = 1 + (surface.cells?.contrast ?? 0) * CELL_FLOOR;
  return cells > 0 ? 1 - surface.waves.reduce((s, t) => s + Math.abs(t.amplitude), 0) - (1 - 1 / most) / cells : 0;
}

/** Waves with more radians than this across the radius average out of the disc's integral (below amplitude / k). */
const INTEGRAL_CUTOFF = 24;
/** As many cells per radius hold the mean of the disc to contrast / (√π · 32), 0.3 % at a contrast of 0.17. */
const CELL_CUTOFF = 32;

/** The part of a body that its pose, illumination and model fix (Body in points.wgsl). */
export interface Shape {
  /** Image of the unit disc's axes, ENU, in units of the angular equatorial radius. u points to the light. */
  axisU: Vec3;
  axisV: Vec3;
  /** The same axes and w, toward the observer, in body coordinates. */
  frameU: Vec3;
  frameV: Vec3;
  frameW: Vec3;
  /** Light along u and w, and 1 + cos of the terminator's angle without cancellation for a thin crescent. */
  sunU: number;
  sunW: number;
  versine: number;
  /** (equatorial / polar radius)² − 1. */
  oblateness: number;
  /** 1 / ∫ w du dv over the unit disc. */
  inverseIntegral: number;
  /** Photocentre in u, v and the mean variance per axis about it, in units of the radius. */
  centreU: number;
  centreV: number;
  variance: number;
}
const v3 = (): Vec3 => [0, 0, 0];
export const createShape = (): Shape => ({
  axisU: v3(),
  axisV: v3(),
  frameU: v3(),
  frameV: v3(),
  frameW: v3(),
  sunU: 0,
  sunW: 0,
  versine: 0,
  oblateness: 0,
  inverseIntegral: 0,
  centreU: 0,
  centreV: 0,
  variance: 0,
});

/** Gauss–Legendre on [0, 1]. */
function gauss(n: number) {
  const x = new Float64Array(n),
    w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5)),
      d = 1;
    for (let k = 0; k < 20; k++) {
      let a = 1,
        b = 0;
      for (let j = 1; j <= n; j++) [a, b] = [((2 * j - 1) * z * a - (j - 1) * b) / j, a];
      d = (n * (z * a - b)) / (z * z - 1);
      z -= a / d;
    }
    x[i] = (1 + z) / 2;
    w[i] = 1 / ((1 - z * z) * d * d);
  }
  return { x, w };
}
const SMOOTH = gauss(12),
  DETAILED = gauss(48),
  CELLULAR = gauss(80);
// Private scratch. A shape owns its vectors.
const eye = v3(),
  light = v3(),
  at = v3();

function imageInto(out: Vec3, m: Vec3, flat: number, enuToBody: Mat3, direction: Vec3) {
  eye[0] = m[0];
  eye[1] = m[1];
  eye[2] = m[2] * flat;
  mulTransposeInto(out, enuToBody, eye);
  const along = dot(out, direction);
  for (let i = 0; i < 3; i++) out[i] = out[i]! - along * direction[i]!;
}

/**
 * The shape of a spheroid of polar / equatorial radius `flat` whose centre lies in `direction`, lit from `toSun`
 * (both ENU). `enuToBody` gives its axes, the third the pole.
 */
export function shapeInto(
  out: Shape,
  direction: Vec3,
  toSun: Vec3,
  enuToBody: Mat3,
  flat: number,
  surface?: Surface,
  days = 0,
): Shape {
  const { frameU: u, frameV: v, frameW: w } = out;
  mulInto(eye, enuToBody, direction);
  mulInto(light, enuToBody, toSun);
  scaleInto(w, eye, -1);
  w[2] /= flat;
  scaleInto(w, w, 1 / norm(w));
  light[2] /= flat;
  if (surface?.limb) light[0] = light[1] = light[2] = 0;
  const sw = dot(light, w);
  for (let i = 0; i < 3; i++) u[i] = light[i]! - sw * w[i]!;
  let su = norm(u);
  // At full phase any axis will do. It must only be perpendicular.
  if (su < 1e-9) {
    su = 0;
    if (Math.abs(w[2]) < 0.9) {
      u[0] = -w[1];
      u[1] = w[0];
      u[2] = 0;
    } else {
      u[0] = 0;
      u[1] = -w[2];
      u[2] = w[1];
    }
  }
  scaleInto(u, u, 1 / norm(u));
  v[0] = w[1] * u[2] - w[2] * u[1];
  v[1] = w[2] * u[0] - w[0] * u[2];
  v[2] = w[0] * u[1] - w[1] * u[0];
  out.sunU = su;
  out.sunW = sw;
  const s = Math.sqrt(su * su + sw * sw),
    c = surface?.limb ? 1 : sw / s;
  out.versine = c < 0 ? (su / s) ** 2 / (1 - c) : 1 + c;
  out.oblateness = 1 / (flat * flat) - 1;
  // The stretched axes, projected on the sky: w maps to zero by construction.
  imageInto(out.axisU, u, flat, enuToBody, direction);
  imageInto(out.axisV, v, flat, enuToBody, direction);
  return momentsInto(out, surface, days);
}

/** 1 + the terms at m, without those the disc's integral cannot hold. */
function detail(surface: Surface, days: number, m: Vec3) {
  let sum = 1;
  for (const t of surface.waves)
    if (norm(t.k) <= INTEGRAL_CUTOFF) sum += t.amplitude * Math.cos(dot(t.k, m) + t.phase + (t.rate ?? 0) * days);
  for (const t of surface.spots) {
    const centre = spotCentre(t, days),
      east = unit(cross([0, 0, 1], centre)),
      north = cross(centre, east);
    if (dot(m, centre) > 0) sum += spotAt(t, m, east, north);
  }
  const cells = surface.cells;
  return cells && cells.frequency <= CELL_CUTOFF
    ? sum * cellsAt(cells, m, cellPhase(cells, days), cells.frequency * FRAGMENT <= CELL_CUTOFF)
    : sum;
}

/** The integral, photocentre and variance of the light over the unit disc, by chords along the light. */
export function momentsInto(out: Shape, surface: Surface | undefined, days: number): Shape {
  const { sunU, sunW, versine, oblateness, frameU: U, frameV: V, frameW: W } = out;
  const limb = surface?.limb,
    cellular = !!surface?.cells && surface.cells.frequency <= CELL_CUTOFF,
    patterned = !!surface && (cellular || surface.waves.length > 0 || surface.spots.length > 0);
  const { x: t, w: weight } = cellular ? CELLULAR : patterned ? DETAILED : SMOOTH;
  const n = t.length;
  let z = 0,
    zu = 0,
    zv = 0,
    zuu = 0,
    zvv = 0;
  for (let j = 0; j < n; j++) {
    // Smoothstep nodes both ways: the circle's square root at either end becomes analytic.
    const b = t[j]!,
      top = b * b * (3 - 2 * b),
      v = 2 * top - 1,
      h = 2 * Math.sqrt(top * (1 - top)),
      row = 12 * b * (1 - b) * weight[j]!,
      span = h * versine;
    for (let i = 0; i < n; i++) {
      const a = t[i]!,
        from = (1 - a) * (1 - a) * (1 + 2 * a) * span; // distance from the limb
      const u = h - from,
        w = Math.sqrt(Math.max(0, from * (2 * h - from)));
      let value = limb ? limb[0] + w * (limb[1] + w * limb[2]) : Math.max(0, sunU * u + sunW * w);
      if (!limb && oblateness) {
        const pole = u * U[2] + v * V[2] + w * W[2];
        value /= Math.sqrt(1 + oblateness * pole * pole);
      }
      if (patterned) {
        for (let k = 0; k < 3; k++) at[k] = u * U[k]! + v * V[k]! + w * W[k]!;
        value *= detail(surface, days, at);
      }
      const q = value * row * 6 * a * (1 - a) * weight[i]! * span;
      z += q;
      zu += q * u;
      zv += q * v;
      zuu += q * u * u;
      zvv += q * v * v;
    }
  }
  out.inverseIntegral = z > 0 ? 1 / z : 0;
  const cu = (out.centreU = z > 0 ? zu / z : 0),
    cv = (out.centreV = z > 0 ? zv / z : 0);
  out.variance = z > 0 ? Math.max(0, 0.5 * ((zuu + zvv) / z - cu * cu - cv * cv)) : 0;
  return out;
}
