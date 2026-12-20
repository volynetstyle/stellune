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

export function radiance(scene: Scene) {
  const { r, flat, surface } = scene;
  const eye = scale(mul(scene.enuToBody, scene.direction), -1),
    sun = mul(scene.enuToBody, scene.toSun);
  const right = mul(scene.enuToBody, scene.right),
    up = mul(scene.enuToBody, scene.up);
  const q = 1 / (flat * flat),
    A = eye[0] ** 2 + eye[1] ** 2 + q * eye[2] ** 2;
  const spots = (surface?.spots ?? []).map((s) => {
    const c = unit(s.centre),
      e = unit(cross([0, 0, 1], c));
    return { ...s, c, e, n: cross(c, e) };
  });
  /** Positive where a ray meets the spheroid. Quadratic in x and y. */
  const hit = (x: number, y: number) => {
    const px = (x * right[0] + y * up[0]) / r,
      py = (x * right[1] + y * up[1]) / r,
      pz = (x * right[2] + y * up[2]) / r;
    return (px * eye[0] + py * eye[1] + q * pz * eye[2]) ** 2 - A * (px * px + py * py + q * pz * pz - 1);
  };
  return Object.assign(
    (x: number, y: number) => {
      const px = (x * right[0] + y * up[0]) / r,
        py = (x * right[1] + y * up[1]) / r,
        pz = (x * right[2] + y * up[2]) / r;
      const B = px * eye[0] + py * eye[1] + q * pz * eye[2],
        C = px * px + py * py + q * pz * pz - 1;
      const D = B * B - A * C;
      if (D <= 0) return 0;
      const t = (-B + Math.sqrt(D)) / A;
      const X = px + t * eye[0],
        Y = py + t * eye[1],
        Z = pz + t * eye[2];
      const length = Math.hypot(X, Y, q * Z);
      let value: number;
      if (surface?.limb) {
        const mu = (X * eye[0] + Y * eye[1] + q * Z * eye[2]) / length; // a sphere: the fixture that emits is round
        value = surface.limb[0] + surface.limb[1] * mu + surface.limb[2] * mu * mu;
      } else value = Math.max(0, (X * sun[0] + Y * sun[1] + q * Z * sun[2]) / length);
      if (!surface || value === 0) return value;
      const m: Vec3 = [X, Y, Z / flat];
      let detail = 1;
      for (const w of surface.waves)
        detail += w.amplitude * Math.cos(w.k[0] * m[0] + w.k[1] * m[1] + w.k[2] * m[2] + w.phase);
      for (const s of spots)
        if (dot(m, s.c) > 0)
          detail += s.amplitude * Math.exp(-0.5 * ((dot(m, s.e) / s.east) ** 2 + (dot(m, s.n) / s.north) ** 2));
      // The pattern itself is the model's own function. Its GPU twin, its filter and its place are what is judged.
      if (surface.cells) detail *= cellsAt(surface.cells, m, cellPhase(surface.cells, 0));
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

/** The pixel at (x, y) as a sum over the profile around it, n × n: for a disc too large for `whole`. */
export function around(scene: Scene, total: number, x: number, y: number, n: number) {
  const f = radiance(scene),
    { alpha, reach } = scene,
    K = profile(alpha, reach);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    // Equal steps of sinh: fine in the core, coarse in the wings.
    const top = Math.asinh(reach / alpha),
      t = ((i + 0.5) / n) * top,
      rho = alpha * Math.sinh(t);
    const area = (((rho * alpha * Math.cosh(t) * top) / n) * 2 * Math.PI) / n;
    for (let j = 0; j < n; j++) {
      const a = (2 * Math.PI * (j + (i % 2) / 2)) / n,
        dx = rho * Math.cos(a),
        dy = rho * Math.sin(a);
      const value = f(x + dx, y + dy);
      if (value) sum += value * K(dx, dy) * area;
    }
  }
  return sum / total;
}
