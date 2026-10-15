import {
  warpDisk,
  type ProjectionParameters,
  type Vec2,
  type Vec3,
} from '../certificates/certified.ts';

/** Columns use orthonormal tangent vectors and radians, never longitude/latitude increments. */
export type Matrix2 = readonly [number, number, number, number];
export interface ProjectionDifferential {
  readonly pixel: Vec2;
  readonly tangent: readonly [Vec3, Vec3];
  /** Row-major screen-pixel derivatives per radian of spherical motion. Image Y points up. */
  readonly jacobian: Matrix2;
  readonly sigmaMin: number;
  readonly sigmaMax: number;
  readonly anisotropy: number;
  /** Signed pixel area per steradian. Positive in the supplied orientation-preserving family. */
  readonly determinant: number;
  readonly area: number;
}

/** Stable singular values, including conformal matrices and highly unequal scales. */
export function singularValues([a, b, c, d]: Matrix2) {
  const determinant = a * d - b * c;
  const sigmaMax = (Math.hypot(a + d, c - b) + Math.hypot(a - d, c + b)) / 2;
  const sigmaMin = sigmaMax === 0 ? 0 : Math.min(sigmaMax, Math.abs(determinant) / sigmaMax);
  return { sigmaMin, sigmaMax, determinant };
}

/**
 * Analytic differential of the circular v0.1 model in an orthonormal spherical frame.
 * a=epsilon=0 gives the stereographic baseline. At the boundary this is the disk's
 * interior differential, not the non-differentiable identity extension used offscreen.
 * Results describe Number execution of exact formulas, not a floating-point certificate.
 */
export function projectionDifferential(
  direction: Vec3,
  params: ProjectionParameters,
): ProjectionDifferential | null {
  const { halfFovTan: t, radius: R, radialParameter: a, nonradialParameter: e } = params;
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
    e < 0.1
  ))
    throw new RangeError('Invalid differential parameters');
  const [nx, ny, nz] = direction;
  if (!direction.every(Number.isFinite) || Math.abs(Math.hypot(...direction) - 1) > 1e-9)
    throw new RangeError('Differential requires a unit direction');
  const denominator = 1 + nz;
  if (denominator <= 1e-12) return null;
  const ux = nx / (t * denominator),
    uy = ny / (t * denominator);
  const r2 = ux * ux + uy * uy;
  if (r2 > 1 + 1e-12) return null;
  const v: Vec3 = Math.abs(nz) < 0.9 ? [-ny, nx, 0] : [nz, 0, -nx];
  const length = Math.hypot(...v);
  const right: Vec3 = [v[0] / length, v[1] / length, v[2] / length];
  const up: Vec3 = [
    ny * right[2] - nz * right[1],
    nz * right[0] - nx * right[2],
    nx * right[1] - ny * right[0],
  ];
  const b = 1 + a * (1 - r2),
    bx = ux * b,
    by = uy * b;
  const b00 = b - 2 * a * ux * ux,
    b01 = -2 * a * ux * uy,
    b11 = b - 2 * a * uy * uy;
  const w00 = 1 + e * by * (1 - 3 * bx * bx - by * by);
  const w01 = e * bx * (1 - bx * bx - 3 * by * by);
  const m00 = w00 * b00 + w01 * b01,
    m01 = w00 * b01 + w01 * b11;
  const column = (v: Vec3): Vec2 => {
    const dx = (v[0] * denominator - nx * v[2]) / (t * denominator * denominator);
    const dy = (v[1] * denominator - ny * v[2]) / (t * denominator * denominator);
    return [R * (m00 * dx + m01 * dy), R * (b01 * dx + b11 * dy)];
  };
  const c0 = column(right),
    c1 = column(up);
  const jacobian: Matrix2 = [c0[0], c1[0], c0[1], c1[1]];
  const { sigmaMin, sigmaMax, determinant } = singularValues(jacobian);
  const pixel = warpDisk(ux, uy, a, e);
  return {
    pixel: [R * pixel[0], R * pixel[1]],
    tangent: [right, up],
    jacobian,
    sigmaMin,
    sigmaMax,
    determinant,
    area: Math.abs(determinant),
    anisotropy: sigmaMax / sigmaMin,
  };
}
