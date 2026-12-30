// The light on a planet whose surface was mapped (src/physics/planetMapData.ts), as shaders/mapped.wgsl draws it: the law by
// which a place reflects sunlight, the rings of Saturn with the shadows between them and the globe, and the integral over
// all of it. A map holds the reflectance of a place and no light. The magnitude stays the integral, so that a map only moves
// the light over the disc.
import { planetMagnitude } from '../astro/bodies.ts';
import { dot, mulInto, norm, type Mat3, type Vec3 } from '../astro/vec.ts';

/** X, Y, Z and scotopic V′. */
export type Channels = readonly [number, number, number, number];

/**
 * Relative radiance of an even surface, the cosines of incidence and emission given: Minnaert's law of exponent k where the
 * Sun stands behind the observer, μ^(2k−1). That law is not finite at the limb of other phases. This one is, keeps its form
 * under exchange of the two directions, and has two known laws in it: k = 1 is Lambert's, k = ½ Lommel and Seeliger's.
 */
export const reflected = (sunward: number, eyeward: number, k: number) =>
  sunward > 0 ? sunward * (0.5 * (sunward + eyeward)) ** (2 * k - 2) : 0;

/**
 * The mean cosine below which the colour of a place no longer follows the exponents of the channels: they were fitted to
 * what is seen less aslant (OPAL and planetMapData.ts), and on to the limb they would tint a thin edge of it that nobody
 * measured. The light goes on by the exponent of Y.
 */
export const COLOURED_FROM = 0.25;
/** The factor that turns `reflected` for Y into that of a channel. */
export const tinted = (sunward: number, eyeward: number, k: number, kY: number) =>
  Math.max(COLOURED_FROM, 0.5 * (sunward + eyeward)) ** (2 * (k - kY));

/** A map with one level of it for the integral: the pattern at latitudes and longitudes of the unit sphere, from the
 *  north and 0° E, four channels to a place. */
export interface Pattern {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

/** The rings by the distance from the axis, from `inner` to `outer`, in equatorial radii of the planet, evenly. */
export interface RingProfile {
  readonly inner: number;
  readonly outer: number;
  /** Optical depth along the axis. */
  readonly depth: Float32Array;
  /** Albedo × phase function of the particles at RING_PHASE, four channels to a place, at places of its own. */
  readonly albedo: Float32Array;
}
/** The phase angle at which the albedo of the rings was measured, degrees. */
export const RING_PHASE = 2.11;

/** How much brighter the rings are at a phase angle than at RING_PHASE: what the measured magnitudes of Saturn leave for
 *  them with the globe taken out, where the rings are wide open. */
export function ringSurge(phase: number) {
  const open = 0.45,
    rings = (a: number) =>
      10 ** (-0.4 * planetMagnitude('saturn', 1, 1, a, open)) -
      10 ** (-0.4 * (-8.95 - 3.7e-4 * a + 6.16e-4 * a * a)) * 0.85;
  return rings(Math.min(phase, 6.5)) / rings(RING_PHASE);
}

/** The light that the rings return, relative to a white Lambert surface under the same Sun, for a unit of albedo × phase
 *  function: single scattering in a flat layer of this depth. The sines of the elevations of the Sun and the eye
 *  over it are positive on the side that is seen. */
export function ringLight(depth: number, sun: number, eye: number) {
  const s = Math.abs(sun);
  if (s < 1e-6 || eye < 1e-6) return 0;
  if (sun > 0) return (0.25 * s * -Math.expm1(-depth * (1 / s + 1 / eye))) / (s + eye);
  // From behind: what comes through. Equal angles are the limit of the quotient.
  const d = eye - s;
  return Math.abs(d) < 1e-4 * eye
    ? (0.25 * depth * Math.exp(-depth / eye)) / eye
    : (0.25 * s * (Math.exp(-depth / eye) - Math.exp(-depth / s))) / d;
}

/** Texels of the table of the rings, and the numbers of each: light in four channels, then what they let through to the
 *  eye and from the Sun. */
export const RING_TEXELS = 2048,
  RING_FLOATS = 6;

/** What the rings do to light at one moment, by their distance from the axis. */
export function ringTableInto(out: Float32Array, rings: RingProfile, sun: number, eye: number, phase: number) {
  const side = eye < 0 ? -1 : 1,
    e = Math.max(1e-4, Math.abs(eye)),
    s = Math.max(1e-4, Math.abs(sun)),
    gain = ringSurge(phase),
    { depth, albedo } = rings,
    places = albedo.length / 4;
  for (let i = 0; i < RING_TEXELS; i++) {
    const at = (depth.length * (i + 0.5)) / RING_TEXELS - 0.5,
      j = Math.min(depth.length - 2, Math.max(0, Math.floor(at))),
      t = Math.min(1, Math.max(0, at - j)),
      tau = depth[j]! * (1 - t) + depth[j + 1]! * t,
      light = gain * ringLight(tau, sun * side, e);
    const p = (places * (i + 0.5)) / RING_TEXELS - 0.5,
      k = Math.min(places - 2, Math.max(0, Math.floor(p))),
      q = Math.min(1, Math.max(0, p - k));
    for (let c = 0; c < 4; c++)
      out[RING_FLOATS * i + c] = light * (albedo[4 * k + c]! * (1 - q) + albedo[4 * k + 4 + c]! * q);
    out[RING_FLOATS * i + 4] = Math.exp(-tau / e);
    out[RING_FLOATS * i + 5] = Math.exp(-tau / s);
  }
  return out;
}

/**
 * The table summed from the inner edge out to each of its texels, times their width in radii, so that the mean between any two
 * distances is a difference. Four channels of light, then in a second row what the rings keep back on the way to the eye,
 * from the Sun, and by both at one place: beyond their edges none of them has anything.
 */
export function ringSumsInto(out: Float32Array, table: Float32Array, rings: RingProfile) {
  const width = (rings.outer - rings.inner) / RING_TEXELS,
    row = 4 * (RING_TEXELS + 1);
  out.fill(0);
  for (let c = 0; c < RING_FLOATS + 1; c++) {
    const to = c < 4 ? c : row + c - 4;
    let sum = 0;
    for (let i = 0; i < RING_TEXELS; i++) {
      const at = RING_FLOATS * i;
      sum +=
        width * (c < 4 ? table[at + c]! : 1 - (c < RING_FLOATS ? table[at + c]! : table[at + 4]! * table[at + 5]!));
      out[to + 4 * (i + 1)] = sum;
    }
  }
  return out;
}

/** A planet at one moment on its own axes, the third the pole, and in units of its equatorial radius. */
export interface Lit {
  /** From the observer to the planet, and from the planet to the Sun. Unit vectors. */
  readonly eye: Vec3;
  readonly sun: Vec3;
  /** Polar over equatorial radius. */
  readonly flat: number;
}
export function litInto(out: Lit, enuToBody: Mat3, direction: Vec3, toSun: Vec3) {
  mulInto(out.eye, enuToBody, direction);
  mulInto(out.sun, enuToBody, toSun);
  return out;
}

/** Nodes along each side of the square that the disc is mapped from. */
const NODES = 32;
/** t²(3 − 2t) at evenly spaced nodes, with its weight: smooth to the second order at the edge. */
const node = Float64Array.from({ length: NODES }, (_, i) => (i + 0.5) / NODES);
const place = node.map((t) => t * t * (3 - 2 * t)),
  weight = node.map((t) => (6 * t * (1 - t)) / NODES);
const e3: Vec3 = [0, 0, 0],
  s3: Vec3 = [0, 0, 0],
  u3: Vec3 = [0, 0, 0],
  v3: Vec3 = [0, 0, 0],
  m: Vec3 = [0, 0, 0];

/** A pattern at a place of the unit sphere, between its four neighbours. */
function patternAt(out: Float64Array, { width, height, data }: Pattern, p: Vec3) {
  let x = Math.atan2(p[1], p[0]) / (2 * Math.PI);
  x = (x - Math.floor(x)) * width - 0.5;
  const y = Math.min(
    height - 1,
    Math.max(0, (0.5 - Math.asin(Math.min(1, Math.max(-1, p[2]))) / Math.PI) * height - 0.5),
  );
  const i = Math.floor(x),
    j = Math.min(height - 2, Math.floor(y)),
    a = x - i,
    b = y - j,
    left = ((i + width) % width) * 4,
    right = ((i + 1) % width) * 4,
    top = j * width * 4,
    down = top + width * 4;
  for (let c = 0; c < 4; c++)
    out[c] =
      (1 - b) * ((1 - a) * data[top + left + c]! + a * data[top + right + c]!) +
      b * ((1 - a) * data[down + left + c]! + a * data[down + right + c]!);
}

/** The table of the rings between its texels, or what is there without rings. */
const ringAt = (table: Float32Array, rings: RingProfile, radius: number, column: number) => {
  const x = ((radius - rings.inner) / (rings.outer - rings.inner)) * RING_TEXELS;
  return x < 0 || x >= RING_TEXELS ? 1 : table[RING_FLOATS * Math.floor(x) + column]!;
};

const seen = new Float64Array(4),
  total = new Float64Array(4),
  bare = new Float64Array(4);
/**
 * What makes shares of the planet's flux of the radiance of mapped.wgsl, for each channel of the globe and then of the rings,
 * the sky measured in squared equatorial radii. The globe alone would integrate to one. With the rings the two together do in Y,
 * for their light is a part of the magnitude; in X and Z the rings bring a colour of their own. `albedo` is the mean
 * reflectance of the globe's disc in each channel, which the light of the rings is measured against.
 */
export function mapGainInto(
  out: Float64Array,
  lit: Lit,
  law: Channels,
  pattern: Pattern,
  rings?: { profile: RingProfile; table: Float32Array; albedo: Channels },
) {
  const { eye, sun, flat } = lit;
  // The spheroid as a sphere: z is stretched, and so are the directions.
  for (let i = 0; i < 3; i++) {
    const f = i === 2 ? flat : 1;
    e3[i] = -eye[i]! / f;
    s3[i] = sun[i]! / f;
  }
  const el = norm(e3),
    sw = dot(s3, e3) / el;
  for (let i = 0; i < 3; i++) u3[i] = s3[i]! - (sw * e3[i]!) / el;
  let su = norm(u3);
  if (su < 1e-6) {
    // Full phase: any axis will do.
    const i = Math.abs(e3[2]) < 0.9 * el ? 2 : 0;
    for (let k = 0; k < 3; k++) u3[k] = (k === i ? 1 : 0) - (e3[i]! * e3[k]!) / (el * el);
    su = 0;
  }
  const ul = norm(u3);
  for (let i = 0; i < 3; i++) u3[i]! /= ul;
  for (let i = 0; i < 3; i++) v3[i] = (e3[(i + 1) % 3]! * u3[(i + 2) % 3]! - e3[(i + 2) % 3]! * u3[(i + 1) % 3]!) / el;
  // The part of the sky that the disc covers is |e| × flat of that of a sphere: the shadow of a stretched sphere.
  const s = Math.hypot(su, sw),
    c = sw / s,
    lune = c < 0 ? (su / s) ** 2 / (1 - c) : 1 + c,
    oblateness = 1 / (flat * flat) - 1,
    area = el * flat;
  total.fill(0);
  bare.fill(0);
  for (let j = 0; j < NODES; j++) {
    const v = 2 * place[j]! - 1,
      h = Math.sqrt(Math.max(0, 1 - v * v)),
      span = h * lune;
    for (let i = 0; i < NODES; i++) {
      const from = place[i]! * span,
        u = h - from,
        w = Math.sqrt(Math.max(0, from * (2 * h - from)));
      for (let k = 0; k < 3; k++) m[k] = u * u3[k]! + v * v3[k]! + (w * e3[k]!) / el;
      const normal = 1 / Math.sqrt(1 + oblateness * m[2] * m[2]),
        sunward = (su * u + sw * w) * normal,
        eyeward = el * w * normal,
        q = area * 2 * weight[j]! * span * weight[i]!;
      if (!(sunward > 0)) continue;
      patternAt(seen, pattern, m);
      let kept = 1;
      if (rings) {
        const z = m[2] * flat;
        // Toward the eye and toward the Sun: whether the plane of the rings lies that way, and where it is crossed.
        for (let way = -1; way < 2; way += 2) {
          const d = way < 0 ? eye : sun,
            along = (way * -z) / d[2];
          if (!(along > 0)) continue;
          const x = m[0] + way * along * d[0],
            y = m[1] + way * along * d[1];
          kept *= ringAt(rings.table, rings.profile, Math.hypot(x, y), way < 0 ? 4 : 5);
        }
      }
      const even = q * reflected(sunward, eyeward, law[1]);
      for (let k = 0; k < 4; k++) {
        const light = even * seen[k]! * tinted(sunward, eyeward, law[k]!, law[1]);
        bare[k]! += light;
        total[k]! += light * kept;
      }
    }
  }
  let share = 1;
  if (rings) {
    // In Y, relative to a white Lambert surface: the globe's own mean over its disc is its albedo.
    const globe = (rings.albedo[1] * Math.PI * area * total[1]!) / bare[1]!;
    share = (rings.albedo[1] * Math.PI * area) / (globe + ringSum(lit, rings.profile, rings.table));
  }
  for (let k = 0; k < 4; k++) {
    out[k] = share / bare[k]!;
    out[4 + k] = rings ? share / (rings.albedo[k]! * Math.PI * area) : 0;
  }
  return out;
}

const AROUND = 96,
  ACROSS = 64;
/** The light of the rings in Y over the sky: what the globe neither covers nor shades. */
function ringSum({ eye, sun, flat }: Lit, { inner, outer }: RingProfile, table: Float32Array) {
  let sum = 0;
  const per = RING_TEXELS / ACROSS;
  for (let i = 0; i < ACROSS; i++) {
    const r = inner + ((outer - inner) * (i + 0.5)) / ACROSS;
    let light = 0;
    for (let k = i * per; k < (i + 1) * per; k++) light += table[RING_FLOATS * k + 1]!;
    let open = 0;
    for (let j = 0; j < AROUND; j++) {
      const a = (2 * Math.PI * (j + 0.5)) / AROUND;
      m[0] = r * Math.cos(a);
      m[1] = r * Math.sin(a);
      m[2] = 0;
      if (!behind(m, eye, -1, flat) && !behind(m, sun, 1, flat)) open++;
    }
    sum += ((light / per) * r * (outer - inner) * 2 * Math.PI * open) / (ACROSS * AROUND);
  }
  return sum * Math.abs(eye[2]);
}
/** Whether the globe stands between a place of the rings and what lies along `sign` · d. */
function behind(p: Vec3, d: Vec3, sign: number, flat: number) {
  const z = (sign * d[2]) / flat,
    x = sign * d[0],
    y = sign * d[1],
    a = x * x + y * y + z * z,
    b = p[0] * x + p[1] * y;
  return b < 0 && b * b > a * (p[0] * p[0] + p[1] * p[1] - 1);
}
