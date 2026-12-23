// The law of light.wgsl, place.wgsl and display.wgsl in Float64, pixel by pixel, from what a frame leaves behind: its
// targets, the state of the eye and the uniform of the display. An independent statement of the law, not a port: the
// sums are the plain ones, over every cell in reach.
import { mesopic } from './retina.ts';

export interface Seen {
  width: number;
  height: number;
  /** The uniform `Display` (light.wgsl), as words. */
  uniform: ArrayLike<number>;
  /** The state of the eye (adapt.wgsl). */
  state: ArrayLike<number>;
  /** XYZV × state[13]; XYZV × state[0]; XYZV of the Moon. */
  scene: Float32Array;
  points: Float32Array;
  lunar: Float32Array;
  /** Gains of the places of a magnified view (Inspected.readWhites). */
  whites: { columns: number; rows: number; cell: number; gains: ArrayLike<number> };
}
type V3 = [number, number, number];
type V4 = [number, number, number, number];
const DEG = Math.PI / 180;
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
const cross = (a: ArrayLike<number>, b: ArrayLike<number>): V3 => [
  a[1]! * b[2]! - a[2]! * b[1]!,
  a[2]! * b[0]! - a[0]! * b[2]!,
  a[0]! * b[1]! - a[1]! * b[0]!,
];
const unit = (a: V3): V3 => {
  const n = Math.hypot(...a);
  return [a[0] / n, a[1] / n, a[2] / n];
};
const angle = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b)) / DEG;
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** CIE 146:2002 for 25 years and brown eyes, softened inside 0.1°. */
export const stray = (degrees: number) => {
  const t = Math.hypot(degrees, 0.1),
    age = 1 + (25 / 62.5) ** 4;
  return 10 / t ** 3 + (5 / t ** 2 + 0.05 / t) * age + 0.00125;
};

export const lum = (p: number, s: number, m: number) => (m * p + (1 - m) * s * 0.402) / (m + (1 - m) * 0.402);
export const key = (l: number) => {
  const x = Math.min(1, Math.max(0, (Math.log10(Math.max(l, 1e-6)) + 3.5) / (Math.log10(50) + 3.5)));
  return 0.035 * (0.18 / 0.035) ** x * Math.max(l / 50, 1) ** (1 / 3);
};
export const placeKey = (l: number, whole: number) => {
  const top = Math.max(whole, 50);
  return key(Math.min(l, top)) * Math.max(l / top, 1) ** 0.25;
};

/** Where in a frame the uniform's fields lie, in words. */
const AT = { star: 48, whites: 52, places: 60, samples: 64 };

export class Law {
  readonly m: number;
  /** M: the luminance that the eye as a whole is adapted to. */
  readonly whole: number;
  private readonly u: ArrayLike<number>;
  private readonly s: ArrayLike<number>;
  private asked?: { columns: number; rows: number; cell: number; pairs: Float64Array };

  constructor(readonly seen: Seen) {
    this.u = seen.uniform;
    this.s = seen.state;
    this.m = this.u[23]! > 0.5 ? this.s[3]! : 1;
    this.whole = lum(this.s[1]!, this.s[2]!, this.m);
  }
  private v3(at: number): V3 {
    return [this.u[at]!, this.u[at + 1]!, this.u[at + 2]!];
  }
  direction(px: number, py: number): V3 {
    const u = this.u,
      edge = u[3]!,
      k = u[7]!;
    const x = ((px / u[12]!) * 2 - 1) * u[11]! * edge,
      y = (1 - (py / u[13]!) * 2) * edge,
      rho = Math.hypot(x, y),
      theta = k <= 1 ? Math.atan(rho) : k * Math.atan(rho / k);
    const [r, up, f] = [this.v3(0), this.v3(4), this.v3(8)],
      side = rho > 0 ? Math.sin(theta) / rho : 0;
    return [0, 1, 2].map((i) => Math.cos(theta) * f[i]! + side * (x * r[i]! + y * up[i]!)) as V3;
  }
  /** The scattered light at a pixel, XYZV, from the flux of the Sun and the Moon at the eye. */
  stray(px: number, py: number): V4 {
    const { u, s } = this,
      out: V4 = [0, 0, 0, 0];
    if (!(u[15]! > 0.5)) return out;
    const dir = this.direction(px, py);
    const add = (at: number, scotopic: number, k: number) => {
      for (let c = 0; c < 4; c++) out[c]! += (c < 3 ? s[at + c]! : s[scotopic]!) * s[at + 3]! * k;
    };
    if (s[7]! > 0) add(4, 47, stray(angle(dir, this.v3(16))));
    if (s[11]! > 0) {
      const moon = this.v3(20),
        radius = u[25]! / DEG,
        scale = u[25]! / u[43]!,
        away = angle(dir, moon),
        far = stray(away);
      let k = far;
      if (away * scale < 8 * radius) {
        const y = unit(cross(this.v3(40), moon)),
          x = cross(moon, y);
        let near = 0;
        for (let i = 0; i < 24; i++) {
          const at = AT.samples + 4 * i;
          near +=
            u[at + 2]! *
            stray(
              Math.hypot(
                (dot(dir, x) / DEG) * scale - radius * u[at]!,
                (dot(dir, y) / DEG) * scale - radius * u[at + 1]!,
              ),
            );
        }
        k = near + (far - near) * smooth(4 * radius, 8 * radius, away * scale);
      }
      add(8, 48, k);
    }
    return out;
  }
  /** All the light of a pixel but the scattered one, XYZV. */
  drawn(x: number, y: number): V4 {
    const { width, scene, points, lunar } = this.seen,
      i = 4 * (y * width + x);
    return [0, 1, 2, 3].map((c) => scene[i + c]! / this.s[13]! + points[i + c]! / this.s[0]! + lunar[i + c]!) as V4;
  }
  light(x: number, y: number): V4 {
    const v = this.stray(x + 0.5, y + 0.5);
    return this.drawn(x, y).map((d, c) => d + v[c]!) as V4;
  }

  /** What the cells ask their places to adapt to: pairs of photopic and scotopic luminance. */
  places() {
    if (this.asked) return this.asked;
    const { u, m, whole } = this,
      { width, height } = this.seen;
    const [columns, rows, cell, sigma] = [0, 1, 2, 3].map((i) => u[AT.places + i]!) as V4,
      share = u[AT.star + 3]!;
    const sums = new Float64Array(3 * columns * rows);
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < columns; c++) {
        const x1 = Math.min(width, (c + 1) * cell),
          y1 = Math.min(height, (r + 1) * cell),
          v = this.stray((c * cell + x1) / 2, (r * cell + y1) / 2),
          n = (x1 - c * cell) * (y1 - r * cell),
          at = 3 * (r * columns + c);
        for (let y = r * cell; y < y1; y++)
          for (let x = c * cell; x < x1; x++) {
            const s = this.drawn(x, y),
              Y = Math.max(0, s[1] + v[1]),
              V = Math.max(0, s[3] + v[3]),
              e = Math.max(0, lum(Y, V, m) / whole - 2) / n;
            sums[at]! += e;
            sums[at + 1]! += e * Y;
            sums[at + 2]! += e * V;
          }
      }
    const reach = Math.ceil(3 * sigma),
      weights = Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-0.5 * ((i - reach) / sigma) ** 2));
    const line = (from: Float64Array, count: number, step: number, lines: number, next: number) => {
      const out = new Float64Array(from.length);
      for (let l = 0; l < lines; l++)
        for (let i = 0; i < count; i++) {
          let w = 0;
          const at = 3 * (l * next + i * step);
          for (let j = Math.max(0, i - reach); j <= Math.min(count - 1, i + reach); j++) {
            const g = weights[j - i + reach]!;
            w += g;
            for (let k = 0; k < 3; k++) out[at + k]! += g * from[3 * (l * next + j * step) + k]!;
          }
          for (let k = 0; k < 3; k++) out[at + k]! /= w;
        }
      return out;
    };
    const pooled = line(line(sums, columns, 1, rows, columns), rows, columns, columns, 1);
    const all = [0, 0, 0];
    for (let i = 0; i < sums.length; i++) all[i % 3]! += sums[i]!;
    const pairs = new Float64Array(2 * columns * rows);
    for (let i = 0; i < columns * rows; i++) {
      const D = pooled[3 * i]!;
      if (!(D > 0)) continue;
      const Y = pooled[3 * i + 1]! / D,
        V = pooled[3 * i + 2]! / D,
        here = lum(Y, V, m) / whole;
      const F =
        share < 1
          ? Math.max(here, 1) ** share *
            Math.max(lum(all[1]! / all[0]!, all[2]! / all[0]!, m) / whole, 1) ** (1 - share)
          : here;
      const r = Math.min(1, Math.max(0, (D / F - 0.03) / 0.02));
      pairs[2 * i] = ((Y / here) * F * r) / 4.4;
      pairs[2 * i + 1] = ((V / here) * F * r) / 4.4;
    }
    return (this.asked = { columns, rows, cell, pairs });
  }

  /** A, the luminance a pixel's place is adapted to, its m, and T, its exposure. */
  state(x: number, y: number, v = this.stray(x + 0.5, y + 0.5)) {
    const { columns, rows, cell, pairs } = this.places(),
      { m, whole, s } = this;
    const p = Math.min(columns - 1, Math.max(0, (x + 0.5) / cell - 0.5)),
      q = Math.min(rows - 1, Math.max(0, (y + 0.5) / cell - 0.5)),
      a = Math.floor(p),
      b = Math.floor(q);
    const at = (k: 0 | 1) => {
      const cellAt = (i: number, j: number) =>
        pairs[2 * (Math.min(rows - 1, j) * columns + Math.min(columns - 1, i)) + k]!;
      return (
        (1 - (q - b)) * ((1 - (p - a)) * cellAt(a, b) + (p - a) * cellAt(a + 1, b)) +
        (q - b) * ((1 - (p - a)) * cellAt(a, b + 1) + (p - a) * cellAt(a + 1, b + 1))
      );
    };
    let pair = [at(0), at(1)] as [number, number];
    if (lum(v[1], v[3], m) > lum(...pair, m)) pair = [v[1], v[3]];
    const asked = lum(...pair, m),
      A = Math.max(whole, Math.min(asked, 8000));
    const own = pair.map((c, k) => (asked > 0 ? (c * A) / asked : 0) * (1 - whole / A) + s[1 + k]!) as [number, number];
    const state = this.u[23]! > 0.5 ? mesopic(...own)[0] : 1,
      seen = lum(...own, state);
    return { A, m: state, T: Math.min(s[0]!, placeKey(seen, whole) / seen) };
  }

  /** What a pixel shows, linear display RGB after the tone curve and the gamut, 0…1; without a star's filter. */
  shown(x: number, y: number): V3 {
    const { m, whole, u, s } = this,
      v = this.stray(x + 0.5, y + 0.5),
      light = this.drawn(x, y).map((d, c) => Math.max(0, d + v[c]!)) as V4;
    const [, Y, , V] = light,
      L = lum(Y, V, m);
    let xyz = light.slice(0, 3) as V3;
    if (u[24]! > 0.5) xyz = adapted(xyz, this.gains(x, y));
    xyz = xyz.map((c) => Math.max(0, c)) as V3;
    const sum = Math.max(1e-12, xyz[0] + xyz[1] + xyz[2]),
      response = coneChroma(Y, xyz, [u[46]!, u[47]!]);
    const coloured = (cones: number): V3 => {
      const c = 1 - (1 - cones) * (1 - response),
        cx = u[44]! + c * (xyz[0] / sum - u[44]!),
        cy = u[45]! + c * (xyz[1] / sum - u[45]!);
      return [cx / cy, 1, Math.max(0, 1 - cx - cy) / cy];
    };
    let out: V3;
    const K = s[0]! * whole;
    if (L <= 2 * whole) out = coloured(m).map((c) => c * L * s[0]!) as V3;
    else {
      const place = this.state(x, y, v),
        beyond = place.T * lum(Y, V, place.m) * (1 - whole / L),
        eye = coloured(m),
        own = coloured(place.m);
      out = eye.map((c, i) => c * Math.max(K, 2 * K - beyond) + own[i]! * beyond) as V3;
    }
    const gain = (1 + out[1] / 144) / (1 + out[1]),
      mapped = out[1] * gain;
    let rgb = [0, 1, 2].map((r) => gain * (u[28 + r]! * out[0] + u[32 + r]! * out[1] + u[36 + r]! * out[2])) as V3;
    const most = Math.max(...rgb);
    if (most > 1) {
      const t = Math.min(1, Math.max(0, (1 - mapped) / Math.max(most - mapped, 1e-6)));
      rgb = rgb.map((c) => mapped + (c - mapped) * t) as V3;
    }
    const least = Math.min(...rgb);
    if (least < 0) rgb = rgb.map((c) => mapped + ((c - mapped) * mapped) / Math.max(mapped - least, 1e-6)) as V3;
    return rgb.map((c) => Math.min(1, Math.max(0, c))) as V3;
  }

  private gains(x: number, y: number): V3 {
    const { columns, rows, cell, gains } = this.seen.whites;
    if (!columns) return [this.s[28]!, this.s[29]!, this.s[30]!];
    const at = AT.whites,
      { u } = this;
    const place = (p: number, k: 0 | 1, n: number) =>
      Math.min(n - 1, Math.max(0, p / cell - 0.5, p * u[at + 4 + k]! + u[at + 6 + k]!));
    const p = place(x + 0.5, 0, columns),
      q = place(y + 0.5, 1, rows),
      a = Math.floor(p),
      b = Math.floor(q);
    return [0, 1, 2].map((c) => {
      const g = (i: number, j: number) => gains[4 * (Math.min(rows - 1, j) * columns + Math.min(columns - 1, i)) + c]!;
      return (
        (1 - (q - b)) * ((1 - (p - a)) * g(a, b) + (p - a) * g(a + 1, b)) +
        (q - b) * ((1 - (p - a)) * g(a, b + 1) + (p - a) * g(a + 1, b + 1))
      );
    }) as V3;
  }
}

/** A linear display value encoded, 0…255. */
export const code = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

const adapted = (xyz: V3, gains: V3): V3 => {
  const cones = [
    0.7328 * xyz[0] + 0.4296 * xyz[1] - 0.1624 * xyz[2],
    -0.7036 * xyz[0] + 1.6975 * xyz[1] + 0.0061 * xyz[2],
    0.003 * xyz[0] + 0.0136 * xyz[1] + 0.9834 * xyz[2],
  ].map((c, i) => c * gains[i]!);
  return [
    1.096124 * cones[0]! - 0.278869 * cones[1]! + 0.182745 * cones[2]!,
    0.454369 * cones[0]! + 0.473533 * cones[1]! + 0.072098 * cones[2]!,
    -0.009628 * cones[0]! - 0.005698 * cones[1]! + 1.015326 * cones[2]!,
  ];
};
function coneChroma(luminance: number, xyz: V3, half: [number, number]) {
  const d = Math.max(xyz[0] + 15 * xyz[1] + 3 * xyz[2], 1e-30),
    u = (4 * xyz[0]) / d - 0.19783,
    v = (9 * xyz[1]) / d - 0.46833,
    along = (u * 0.72046 + v * 0.69346) / Math.max(Math.hypot(u, v), 1e-6),
    warm = (1 + along) ** 2 / 4;
  return luminance / (luminance + half[1] ** (1 - warm) * half[0] ** warm);
}
