// Float64 reference for moon.eclipseShadow (spec/semantics.ts): the share of the Sun's limb-darkened flux, per band,
// that reaches a point past the solid Earth. It shares no code with the producer. Each ray from the point to the
// solar disc is tested against the Earth's ellipsoid. The disc is integrated in μ, the cosine at the Sun's surface, by
// Gauss–Legendre quadrature on the pieces between the radii where the Earth's limb touches a circle of constant μ;
// the blocked share of each circle comes from the roots of the ray's discriminant. The Earth's atmosphere is not here: eclipse.limb, when it exists, adds what passes through it.
import { WGS84_A_KM, WGS84_F } from '../src/astro/earth.ts';
import { SUN_RADIUS_KM } from '../src/astro/bodies.ts';
import { limbDarkening } from '../src/physics/sources.ts';
import { BAND_CENTRE_NM, BAND_COUNT } from '../src/physics/spectralData.ts';

export type V3 = readonly [number, number, number];

/** Positions in km on any one set of inertial axes, each at the instant its light is used. */
export interface ShadowGeometry {
  /** The point on the Moon, when the light that reaches it arrives. */
  readonly point: V3;
  /** The centre of the Sun, when that light left it. */
  readonly sun: V3;
  /** The centre of the Earth, when that light passed it. */
  readonly earth: V3;
  /** The Earth's rotation axis (ITRS +Z), unit, on the same axes. */
  readonly pole: V3;
}

/** The occulting body: an ellipsoid of revolution about the pole. WGS84 unless a test states another convention. */
export interface Occulter {
  readonly equatorialKm: number;
  readonly polarKm: number;
}
export const SOLID_EARTH: Occulter = { equatorialKm: WGS84_A_KM, polarKm: WGS84_A_KM * (1 - WGS84_F) };

export interface QuadratureOptions {
  /** Gauss–Legendre nodes on each smooth piece of the disc in μ. */
  readonly nodes?: number;
  /** Samples of each circle before its transitions are bisected. */
  readonly samples?: number;
  /** Intensity across the disc relative to its centre, per band; Stellune's solar limb darkening by default. */
  readonly intensity?: (band: number, mu: number) => number;
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const unit = (a: V3) => scale(a, 1 / Math.sqrt(dot(a, a)));
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Gauss–Legendre nodes and weights on [0, 1] (Newton on P_n, double precision). */
export function gaussLegendre(n: number): { x: number[]; w: number[] } {
  const x: number[] = [],
    w: number[] = [];
  for (let i = 1; i <= n; i++) {
    let z = Math.cos((Math.PI * (i - 0.25)) / (n + 0.5)),
      dp = 0;
    for (let k = 0; k < 100; k++) {
      let p0 = 1,
        p1 = z;
      for (let l = 2; l <= n; l++) [p0, p1] = [p1, ((2 * l - 1) * z * p1 - (l - 1) * p0) / l];
      dp = (n * (z * p1 - p0)) / (z * z - 1);
      const dz = p1 / dp;
      z -= dz;
      if (Math.abs(dz) < 1e-16) break;
    }
    x.push((1 - z) / 2);
    w.push(1 / ((1 - z * z) * dp * dp));
  }
  return { x, w };
}

/** Scales the component along the pole by a/b: the ellipsoid becomes a sphere of radius a, and rays stay straight. */
const spherical = (v: V3, pole: V3, k: number) => sub(v, scale(pole, -dot(v, pole) * k));

/** Golden-section search for an extremum of f on [a, b]: the larger value when `max`, else the smaller. */
function extremum(f: (x: number) => number, a: number, b: number, max: boolean): number {
  const r = (Math.sqrt(5) - 1) / 2;
  let c = b - r * (b - a),
    d = a + r * (b - a);
  for (let i = 0; i < 80 && b - a > 1e-15; i++) {
    if (max ? f(c) > f(d) : f(c) < f(d)) b = d;
    else a = c;
    c = b - r * (b - a);
    d = a + r * (b - a);
  }
  return (a + b) / 2;
}

/** The root of a continuous f between a and b, where f changes sign, to double precision. */
function bisect(f: (x: number) => number, a: number, b: number): number {
  const fa = f(a) >= 0;
  for (let i = 0; i < 80 && b - a > 1e-15; i++) {
    const m = (a + b) / 2;
    if (f(m) >= 0 === fa) a = m;
    else b = m;
  }
  return (a + b) / 2;
}

/** S per band (16 values in [0, 1]) at one point. */
export function shadowReference(g: ShadowGeometry, occulter = SOLID_EARTH, options: QuadratureOptions = {}): number[] {
  const samples = options.samples ?? 128,
    intensityAt = options.intensity ?? ((band: number, mu: number) => limbDarkening(BAND_CENTRE_NM[band]!, mu));
  const toSun = sub(g.sun, g.point);
  const distance = Math.sqrt(dot(toSun, toSun));
  const e3 = scale(toSun, 1 / distance);
  const e1 = unit(cross(Math.abs(e3[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], e3));
  const e2 = cross(e3, e1);
  const sinRho = SUN_RADIUS_KM / distance;
  const pole = unit(g.pole);
  const k = occulter.equatorialKm / occulter.polarKm - 1;
  const o = spherical(sub(g.point, g.earth), pole, k);
  const r2 = occulter.equatorialKm ** 2;
  // Only an Earth between the point and the Sun casts a shadow on it.
  const between = dot(sub(g.earth, g.point), e3) > 0;
  const [p3, p1, p2] = [spherical(e3, pole, k), spherical(e1, pole, k), spherical(e2, pole, k)];

  /**
   * The circle at x = sin θ / sin ρ around the centre of the Sun: its blocked share, and whether the Earth's limb
   * crosses it.
   */
  const circle = (x: number): [number, boolean] => {
    if (!between) return [0, false];
    const s = x * sinRho,
      c = Math.sqrt(1 - s * s);
    // The discriminant of the ray against the sphere: a trigonometric polynomial of degree 2 in φ, ≥ 0 where it hits.
    const f = (phi: number) => {
      const cp = s * Math.cos(phi),
        sp = s * Math.sin(phi);
      const d: V3 = [
        c * p3[0] + cp * p1[0] + sp * p2[0],
        c * p3[1] + cp * p1[1] + sp * p2[1],
        c * p3[2] + cp * p1[2] + sp * p2[2],
      ];
      const b = dot(o, d);
      return b * b - dot(d, d) * (dot(o, o) - r2);
    };
    const step = (2 * Math.PI) / samples;
    const v: number[] = [];
    for (let i = 0; i < samples; i++) v.push(f(i * step));
    const roots: number[] = [];
    for (let i = 0; i < samples; i++) {
      const a = v[i]!,
        b = v[(i + 1) % samples]!,
        prev = v[(i - 1 + samples) % samples]!;
      const lo = i * step,
        hi = (i + 1) * step;
      if (a >= 0 !== b >= 0) roots.push(bisect(f, lo, hi));
      // Two roots closer than a sample: a sampled extremum of one sign whose refined value has the other.
      const peak = a >= prev && a >= b,
        dip = a <= prev && a <= b;
      if ((peak && a < 0) || (dip && a >= 0)) {
        const at = extremum(f, lo - step, hi, peak);
        if (f(at) >= 0 !== a >= 0) roots.push(bisect(f, lo - step, at), bisect(f, at, hi));
      }
    }
    if (roots.length === 0) return [v[0]! >= 0 ? 1 : 0, false];
    roots.sort((p, q) => p - q);
    let arc = 0;
    for (let i = 0; i < roots.length; i++) {
      const a = roots[i]!,
        b = i + 1 < roots.length ? roots[i + 1]! : roots[0]! + 2 * Math.PI;
      if (f((a + b) / 2) >= 0) arc += b - a;
    }
    return [arc / (2 * Math.PI), true];
  };

  // The limb crosses the circles between two radii, where a circle touches it: the blocked share has a square-root
  // kink at each. Find them, then integrate each smooth piece.
  const grid = 256;
  const crossing: number[] = [];
  for (let i = 0; i <= grid; i++) if (circle(i / grid)[1]) crossing.push(i / grid);
  const breaks = [0, 1];
  if (crossing.length) {
    const first = crossing[0]!,
      last = crossing[crossing.length - 1]!;
    const edge = (inside: number, outside: number) => {
      for (let i = 0; i < 80 && Math.abs(inside - outside) > 1e-16; i++) {
        const m = (inside + outside) / 2;
        if (circle(m)[1]) inside = m;
        else outside = m;
      }
      return (inside + outside) / 2;
    };
    // x → μ = √(1 − x²) reverses the order; the pieces are in μ.
    if (first > 0) breaks.push(Math.sqrt(1 - edge(first, first - 1 / grid) ** 2));
    if (last < 1) breaks.push(Math.sqrt(1 - edge(last, last + 1 / grid) ** 2));
  }
  breaks.sort((p, q) => p - q);

  // dΩ = sin²ρ · μ dμ dφ / cos θ, with μ = √(1 − x²) the cosine at the solar surface. On each piece μ = a + (b − a)
  // (1 − cos πu) / 2, which makes the square roots at its ends smooth in u. Seen and lost light share the nodes, so a
  // point in full light is exactly 1 and in the umbra exactly 0.
  const gl = gaussLegendre(options.nodes ?? 48);
  const seen = new Array<number>(BAND_COUNT).fill(0),
    lost = new Array<number>(BAND_COUNT).fill(0);
  for (let j = 0; j + 1 < breaks.length; j++) {
    const a = breaks[j]!,
      b = breaks[j + 1]!;
    if (b - a <= 0) continue;
    for (let i = 0; i < gl.x.length; i++) {
      const u = gl.x[i]!;
      const mu = a + ((b - a) * (1 - Math.cos(Math.PI * u))) / 2;
      const dmu = ((b - a) * Math.PI * Math.sin(Math.PI * u)) / 2;
      const [share] = circle(Math.sqrt(1 - mu * mu));
      const w = (gl.w[i]! * dmu * mu) / Math.sqrt(1 - (1 - mu * mu) * sinRho * sinRho);
      for (let band = 0; band < BAND_COUNT; band++) {
        const light = w * intensityAt(band, mu);
        seen[band]! += light * (1 - share);
        lost[band]! += light * share;
      }
    }
  }
  return seen.map((v, band) => v / (v + lost[band]!));
}
