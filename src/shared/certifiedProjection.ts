/** v0.1 exact-real family. Number/GLSL execution has no rounding certificate. */
export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];

export const CERTIFIED_RADIAL = 1 / 8;
export const CERTIFIED_NONRADIAL = 1 / 128;
export const CAMERA_INVERSE_STEPS = 40;

export interface ProjectionParameters {
  /** tan(quarter of the full circular FOV), i.e. tan(Theta / 2). */
  readonly halfFovTan: number;
  readonly radius: number;
  readonly radialParameter: number;
  readonly nonradialParameter: number;
  readonly inverseSteps: number;
}

export function inverseRadial(s: number, a = CERTIFIED_RADIAL, steps = CAMERA_INVERSE_STEPS) {
  if (s <= 0 || s >= 1) return s;
  let lo = 0,
    hi = 1;
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    if (mid * (1 + a * (1 - mid * mid)) < s) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Identity outside the disk is an offscreen extension, outside the certified domain. */
export function warpDisk(
  x: number,
  y: number,
  a = CERTIFIED_RADIAL,
  e = CERTIFIED_NONRADIAL,
): Vec2 {
  const r2 = x * x + y * y;
  if (r2 >= 1) return [x, y];
  const b = 1 + a * (1 - r2);
  x *= b;
  y *= b;
  return [x + e * x * y * (1 - x * x - y * y), y];
}

export function unwarpDisk(
  x: number,
  y: number,
  a = CERTIFIED_RADIAL,
  e = CERTIFIED_NONRADIAL,
  steps = CAMERA_INVERSE_STEPS,
): Vec2 {
  if (x * x + y * y >= 1 || (x === 0 && y === 0)) return [x, y];
  if (x !== 0 && e !== 0) {
    let lo = -1,
      hi = 1;
    for (let i = 0; i < steps; i++) {
      const mid = (lo + hi) / 2;
      if (mid + e * mid * y * (1 - mid * mid - y * y) < x) lo = mid;
      else hi = mid;
    }
    x = (lo + hi) / 2;
  }
  let s = Math.hypot(x, y);
  if (s > 1) {
    x /= s;
    y /= s;
    s = 1;
  }
  if (s === 0) return [0, 0];
  const r = inverseRadial(s, a, steps);
  return [(x * r) / s, (y * r) / s];
}

/** det(D(W o B)); screen solid angle divides by this area magnification. */
export function warpDeterminant(x: number, y: number) {
  const r2 = x * x + y * y;
  if (r2 >= 1) return 1;
  const b = 1 + CERTIFIED_RADIAL * (1 - r2);
  const bx = x * b,
    by = y * b;
  return (
    b *
    (1 + CERTIFIED_RADIAL - 3 * CERTIFIED_RADIAL * r2) *
    (1 + CERTIFIED_NONRADIAL * by * (1 - 3 * bx * bx - by * by))
  );
}

/** Circular reference projector; basis conversion belongs to the camera adapter. */
export class CertifiedProjectionFloat64 {
  readonly params: ProjectionParameters;

  constructor(params: ProjectionParameters) {
    const {
      halfFovTan: t,
      radius: R,
      radialParameter: a,
      nonradialParameter: e,
      inverseSteps: n,
    } = params;
    if (!(
      Number.isFinite(t) &&
      t > 0 &&
      Number.isFinite(R) &&
      R > 0 &&
      Number.isFinite(a) &&
      a >= 0 &&
      a < 0.5 &&
      Number.isFinite(e) &&
      e >= 0 &&
      e < 0.1 &&
      Number.isInteger(n) &&
      n >= 1 &&
      n <= 512
    ))
      throw new RangeError('Invalid certified-family parameters');
    this.params = Object.freeze({ ...params });
  }

  /** Camera-local forward +Z, image +X/+Y. */
  project([nx, ny, nz]: Vec3): Vec2 | null {
    const { halfFovTan: t, radius: R, radialParameter: a, nonradialParameter: e } = this.params;
    if (
      ![nx, ny, nz].every(Number.isFinite) ||
      Math.abs(nx * nx + ny * ny + nz * nz - 1) > 1e-9 ||
      nz <= -1
    )
      return null;
    let x = nx / (t * (1 + nz)),
      y = ny / (t * (1 + nz));
    const norm = Math.hypot(x, y);
    if (norm > 1 + 1e-12) return null;
    if (norm > 1) {
      x /= norm;
      y /= norm;
    }
    const pixel = warpDisk(x, y, a, e);
    return [R * pixel[0], R * pixel[1]];
  }

  unproject(pixel: Vec2): Vec3 | null {
    const {
      halfFovTan: t,
      radius: R,
      radialParameter: a,
      nonradialParameter: e,
      inverseSteps: n,
    } = this.params;
    let x = pixel[0] / R,
      y = pixel[1] / R;
    const norm = Math.hypot(x, y);
    if (!Number.isFinite(norm) || norm > 1 + 1e-12) return null;
    if (norm > 1) {
      x /= norm;
      y /= norm;
    }
    const u = unwarpDisk(x, y, a, e, n);
    const sx = t * u[0],
      sy = t * u[1],
      q = sx * sx + sy * sy;
    return [(2 * sx) / (1 + q), (2 * sy) / (1 + q), (1 - q) / (1 + q)];
  }
}
