// Float64 reference for the points pass. The surface is found by intersecting a ray with the spheroid in body axes,
// never through the disc coordinates of src/physics/surface.ts. The profile is the closed-form pixel integral of the
// Moffat profile, less the taper. Image axes are x right, y up, in pixels.
import { cross, dot, mul, scale, unit, type Mat3, type Vec3 } from '../src/astro/vec.ts';
import { cellPhase, cellsAt } from '../src/physics/cells.ts';
import type { Surface } from '../src/physics/surface.ts';

export interface Scene {
  direction: Vec3;
  right: Vec3;
  up: Vec3; // the camera looks along direction
  toSun: Vec3;
  enuToBody: Mat3;
  flat: number;
  surface?: Surface;
  /** Equatorial radius and profile α, pixels. */
  r: number;
  alpha: number;
  reach: number;
}

const [S0, S1, S2, S3, S4, S5, S6, S7, S8, S9, S10] = Array.from({ length: 11 }, (_, k) => {
  let c = 2 * Math.PI;
  for (let i = 2; i <= 2 * k + 1; i++) c *= (2 * Math.PI) / i;
  return k % 2 ? -c : c;
}) as [number, number, number, number, number, number, number, number, number, number, number];
/** The cosine of an angle in turns to 1e-15, by the series of the sine of what is left to a quarter. A pixel of fine
 *  waves asks for it twenty million times: without a branch it takes a third of the time of Math.cos. */
export function cosine(turns: number) {
  const t = Math.abs(turns - Math.floor(turns) - 0.5) - 0.25,
    s = t * t;
  return (
    t *
    (S0 + s * (S1 + s * (S2 + s * (S3 + s * (S4 + s * (S5 + s * (S6 + s * (S7 + s * (S8 + s * (S9 + s * S10))))))))))
  );
}

/** The light of the surface behind a place of the image. Millions of times in a pixel: no arrays are made in it. */
export function radiance(scene: Scene) {
  const { r, flat, surface } = scene;
  const [e0, e1, e2] = scale(mul(scene.enuToBody, scene.direction), -1),
    [s0, s1, s2] = mul(scene.enuToBody, scene.toSun);
  const [r0, r1, r2] = mul(scene.enuToBody, scene.right),
    [u0, u1, u2] = mul(scene.enuToBody, scene.up);
  const q = 1 / (flat * flat),
    A = e0 ** 2 + e1 ** 2 + q * e2 ** 2;
  /** Their angles in turns. */
  const waves = Float64Array.from(
    (surface?.waves ?? []).flatMap((w) => [...[...w.k, w.phase].map((v) => v / (2 * Math.PI)), w.amplitude]),
  );
  const spots = (surface?.spots ?? []).map((s) => {
    const c = unit(s.centre),
      e = unit(cross([0, 0, 1], c));
    return { ...s, c, e, n: cross(c, e) };
  });
  const { limb, cells } = surface ?? {},
    phase = cells && cellPhase(cells, 0);
  /** Positive where a ray meets the spheroid. Quadratic in x and y. */
  const hit = (x: number, y: number) => {
    const px = (x * r0 + y * u0) / r,
      py = (x * r1 + y * u1) / r,
      pz = (x * r2 + y * u2) / r;
    return (px * e0 + py * e1 + q * pz * e2) ** 2 - A * (px * px + py * py + q * pz * pz - 1);
  };
  return Object.assign(
    (x: number, y: number) => {
      const px = (x * r0 + y * u0) / r,
        py = (x * r1 + y * u1) / r,
        pz = (x * r2 + y * u2) / r;
      const B = px * e0 + py * e1 + q * pz * e2,
        C = px * px + py * py + q * pz * pz - 1;
      const D = B * B - A * C;
      if (D <= 0) return 0;
      const t = (-B + Math.sqrt(D)) / A;
      const X = px + t * e0,
        Y = py + t * e1,
        Z = pz + t * e2;
      const length = Math.sqrt(X * X + Y * Y + q * Z * (q * Z));
      let value: number;
      if (limb) {
        const mu = (X * e0 + Y * e1 + q * Z * e2) / length; // a sphere: the fixture that emits is round
        value = limb[0] + limb[1] * mu + limb[2] * mu * mu;
      } else value = Math.max(0, (X * s0 + Y * s1 + q * Z * s2) / length);
      if (!surface || value === 0) return value;
      const z = Z / flat;
      let detail = 1;
      for (let i = 0; i < waves.length; i += 5)
        detail += waves[i + 4]! * cosine(waves[i]! * X + waves[i + 1]! * Y + waves[i + 2]! * z + waves[i + 3]!);
      if (spots.length || cells) {
        const m: Vec3 = [X, Y, z];
        for (const s of spots)
          if (dot(m, s.c) > 0)
            detail += s.amplitude * Math.exp(-0.5 * ((dot(m, s.e) / s.east) ** 2 + (dot(m, s.n) / s.north) ** 2));
        // The pattern itself is the model's own function. Its GPU twin, its filter and its place are what is judged.
        if (cells) detail *= cellsAt(cells, m, phase!);
      }
      return value * detail;
    },
    { hit },
  );
}

export function gauss(n: number) {
  const x = new Float64Array(n),
    w = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let z = Math.cos((Math.PI * (i + 0.75)) / (n + 0.5)),
      d = 1;
    for (let k = 0; k < 30; k++) {
      let a = 1,
        b = 0;
      for (let j = 1; j <= n; j++) [a, b] = [((2 * j - 1) * z * a - (j - 1) * b) / j, a];
      d = (n * (z * a - b)) / (z * z - 1);
      z -= a / d;
    }
    x[i] = z;
    w[i] = 2 / ((1 - z * z) * d * d);
  }
  return { x, w };
}

const corner = (x: number, y: number, s: number) => {
  const p2 = s + x * x,
    q2 = s + y * y,
    p = Math.sqrt(p2),
    q = Math.sqrt(q2);
  return (
    ((x / p) * Math.atan(y / p) * (1 + s / (2 * p2)) +
      (y / q) * Math.atan(x / q) * (1 + s / (2 * q2)) +
      ((s * x * y) / (2 * (s + x * x + y * y))) * (1 / p2 + 1 / q2)) /
    (2 * Math.PI)
  );
};
/** The tapered profile over a pixel. The taper is cut at the pixel's centre, as a sprite is. */
export function profile(alpha: number, reach: number) {
  const s = alpha * alpha,
    q = 1 + (reach * reach) / s,
    edge = 2 / (Math.PI * s * q ** 3);
  const unitScale = 1 / (1 - 1 / (q * q) - edge * Math.PI * reach * reach);
  return (dx: number, dy: number) =>
    dx * dx + dy * dy >= reach * reach
      ? 0
      : unitScale *
        (corner(dx + 0.5, dy + 0.5, s) -
          corner(dx - 0.5, dy + 0.5, s) -
          corner(dx + 0.5, dy - 0.5, s) +
          corner(dx - 0.5, dy - 0.5, s) -
          edge);
}

/** Light samples whose weights sum to one: rows across the light's direction on the image, each over its lit part. */
export function samples(scene: Scene, n: number) {
  const f = radiance(scene),
    { r } = scene;
  let a = [dot(scene.toSun, scene.right), dot(scene.toSun, scene.up)];
  const l = Math.hypot(a[0]!, a[1]!);
  a = l > 1e-9 && !scene.surface?.limb ? [a[0]! / l, a[1]! / l] : [1, 0];
  const at = (u: number, v: number) => [u * a[0]! - v * a[1]!, u * a[1]! + v * a[0]!] as const;
  const g = gauss(n),
    out: number[] = [];
  // The lit set of a row is an interval. The silhouette's ends are the roots of a quadratic. Find the lit part from
  // its brightest sample between them, spaced as the cosine to resolve a crescent at either limb, then bisect its ends.
  const row = (v: number) => {
    const F = (u: number) => f(...at(u, v)),
      H = (u: number) => f.hit(...at(u * r, v));
    const c0 = H(0),
      c2 = (H(1) + H(-1)) / 2 - c0,
      c1 = (H(1) - H(-1)) / 2,
      disc = c1 * c1 - 4 * c2 * c0;
    if (disc <= 0) return undefined;
    const middle = (-c1 / (2 * c2)) * r,
      width = (Math.sqrt(disc) / (2 * Math.abs(c2))) * r;
    let best = 0,
      u0 = 0;
    for (let i = 1; i < 800; i++) {
      const c = middle + Math.cos((Math.PI * i) / 800) * width,
        e = F(c);
      if (e > best) {
        best = e;
        u0 = c;
      }
    }
    if (!best) return undefined;
    const edge = (out: number) => {
      let inside = u0;
      for (let i = 0; i < 60; i++) {
        const c = (inside + out) / 2;
        if (F(c) > 0) inside = c;
        else out = c;
      }
      return inside;
    };
    return [edge(middle - 1.001 * width), edge(middle + 1.001 * width)] as const;
  };
  // Vertical extent of the silhouette.
  let top = 0,
    bottom = 0;
  for (const sign of [1, -1]) {
    let inside = 0,
      out = 1.001 * r;
    for (let i = 0; i < 40; i++) {
      const c = (inside + out) / 2;
      if (row(sign * c)) inside = c;
      else out = c;
    }
    if (sign > 0) top = inside;
    else bottom = -inside;
  }
  let total = 0;
  for (let j = 0; j < n; j++) {
    const t = (Math.PI / 2) * g.x[j]!,
      v = (top + bottom) / 2 + ((top - bottom) / 2) * Math.sin(t);
    const span = row(v);
    if (!span) continue;
    const half = (span[1] - span[0]) / 2,
      mid = (span[0] + span[1]) / 2;
    for (let i = 0; i < n; i++) {
      const p = (Math.PI / 2) * g.x[i]!,
        xy = at(mid + half * Math.sin(p), v);
      const w = f(...xy) * g.w[i]! * g.w[j]! * Math.cos(p) * Math.cos(t) * half;
      total += w;
      out.push(xy[0], xy[1], w);
    }
  }
  for (let i = 2; i < out.length; i += 3) out[i]! /= total;
  // ∫ radiance dA in pixels, for the local integral below.
  return { light: Float64Array.from(out), total: (total * (Math.PI / 2) ** 2 * (top - bottom)) / 2 };
}

/** The pixel at (x, y) as a sum over the whole light: for a disc up to some tens of profile widths. */
export function whole(light: Float64Array, K: (x: number, y: number) => number, x: number, y: number) {
  let sum = 0;
  for (let i = 0; i < light.length; i += 3) sum += light[i + 2]! * K(x - light[i]!, y - light[i + 1]!);
  return sum;
}

/** The nodes of `around` and the profile in them: the same for every pixel and every scene with one profile. */
const nodes = new Map<string, ReturnType<typeof grid>>();
function grid(alpha: number, reach: number, n: number) {
  const K = profile(alpha, reach),
    top = Math.asinh(reach / alpha);
  const rho = new Float64Array(n),
    area = new Float64Array(n),
    kernel = new Float64Array(n * n);
  /** Every second circle is turned by half a step. */
  const [cos, sin] = [Math.cos, Math.sin].map((f) =>
    Float64Array.from({ length: 2 * n }, (_, k) => f((2 * Math.PI * ((k % n) + (k < n ? 0 : 0.5))) / n)),
  ) as [Float64Array, Float64Array];
  for (let i = 0; i < n; i++) {
    // Equal steps of sinh: fine in the core, coarse in the wings.
    const t = ((i + 0.5) / n) * top;
    rho[i] = alpha * Math.sinh(t);
    area[i] = (((rho[i]! * alpha * Math.cosh(t) * top) / n) * 2 * Math.PI) / n;
    for (let j = 0, k = (i % 2) * n; j < n; j++, k++) kernel[i * n + j] = K(rho[i]! * cos[k]!, rho[i]! * sin[k]!);
  }
  return { rho, area, kernel, cos, sin };
}

/** The pixel at (x, y) as a sum over the profile around it, n × n: for a disc too large for `whole`. */
export function around(scene: Scene, total: number, x: number, y: number, n: number) {
  const f = radiance(scene),
    { alpha, reach } = scene,
    key = [alpha, reach, n].join();
  let own = nodes.get(key);
  if (!own) {
    // The scenes of a list differ in little else than these.
    if (nodes.size > 8) nodes.clear();
    nodes.set(key, (own = grid(alpha, reach, n)));
  }
  const { rho, area, kernel, cos, sin } = own;
  let sum = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0, k = (i % 2) * n; j < n; j++, k++) {
      const value = f(x + rho[i]! * cos[k]!, y + rho[i]! * sin[k]!);
      if (value) sum += value * kernel[i * n + j]! * area[i]!;
    }
  return sum / total;
}

/** Whether a surface has detail far too fine for a quadrature over the disc. The profile's neighbourhood is sampled instead. */
export const fine = (s?: Surface) =>
  !!s && (s.waves.some((w) => Math.hypot(...w.k) > 200) || (s.cells?.frequency ?? 0) > 10);

/** The expected pixels of a scene at these points, and those that a coarser quadrature finds: at all of them, or at
 *  every `COARSE`th. */
export const COARSE = 9;
export function integrate(scene: Scene, mode: 'whole' | 'local', points: [number, number][]) {
  const unresolved = fine(scene.surface);
  // Fine zero-mean detail integrates to below its amplitude over its frequency: leave it out of the total.
  const smooth: Scene = unresolved
    ? {
        ...scene,
        surface: {
          ...scene.surface!,
          cells: undefined,
          waves: scene.surface!.waves.filter((w) => Math.hypot(...w.k) <= 200),
        },
      }
    : scene;
  const K = profile(scene.alpha, scene.reach),
    thin = !scene.surface && 1 - dot(scene.toSun, scene.direction) < 0.1 && scene.r < 1000;
  if (mode === 'whole' && !unresolved) {
    // Nodes closer than the profile is wide.
    const n = Math.max(scene.surface ? 96 : 56, Math.ceil((14 * scene.r) / scene.alpha));
    const coarse = samples(scene, (n * 0.7) | 0),
      dense = samples(scene, n);
    return {
      reference: points.map(([x, y]) => whole(dense.light, K, x, y)),
      coarse: points.map(([x, y]) => whole(coarse.light, K, x, y)),
      every: 1,
    };
  }
  const total = samples(smooth, 80).total,
    n = scene.surface?.cells ? 240 : unresolved ? 700 : thin ? 1600 : 500;
  return {
    reference: points.map(([x, y]) => around(scene, total, x, y, n)),
    coarse: points.filter((_, i) => i % COARSE === 0).map(([x, y]) => around(scene, total, x, y, (n * 0.7) | 0)),
    every: COARSE,
  };
}
