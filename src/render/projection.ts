// The camera: how directions on the observer's sphere map to pixels. Nothing here knows what is in the sky.
//
// Every celestial body is defined in direction space alone: a pixel belongs to a disc of angular radius α = asin(R/d)
// around the body's centre m when the angle between the pixel's ray r and m is at most α (scene.wgsl, sunDisc and
// moonDisc). The field of view only decides which rays are sampled, so a body's angle is the same at every FOV and
// resolution while its size in pixels follows the projection. The shaders implement the same family
// (viewDirection in scene.wgsl and display.wgsl, its inverse in points.wgsl); checks/angular.mts holds them to this.

import type { Vec3 } from '../astro/vec.ts';

export interface View {
  /** Azimuth of the view centre from north toward east, radians. */
  azimuth: number;
  elevation: number;
  /** Vertical field of view, radians. */
  fov: number;
}

/** The narrowest and the widest vertical field of view, degrees. */
export const MIN_FOV = 0.002;
export const MAX_FOV = 180;
/** The deepest field on a star. Its place is worked out in Float64, which no other object's is (starDiscs.ts). */
export const STAR_FOV = 1e-9;

/**
 * Vertical FOV → the projection family ρ = k·tan(θ/k): rectilinear (k = 1) to 60°, which is what a window does,
 * moving toward stereographic (k = 2) at 120° so that wide views do not stretch at the edges.
 */
export const projectionK = (fov: number) => 1 + Math.min(1, Math.max(0, (fov - Math.PI / 3) / (Math.PI / 3)));

/** ρ at the top edge of the image. */
export function rhoEdge(fov: number) {
  const k = projectionK(fov);
  return k * Math.tan(fov / 2 / k);
}

/** Angle subtended by one pixel at the image centre, radians. */
export const centrePixelAngle = (fov: number, height: number) => (2 * rhoEdge(fov)) / height;

export function viewBasis(view: View) {
  const ca = Math.cos(view.azimuth),
    sa = Math.sin(view.azimuth),
    ce = Math.cos(view.elevation),
    se = Math.sin(view.elevation);
  const forward: Vec3 = [sa * ce, ca * ce, se];
  const right: Vec3 = [ca, -sa, 0];
  const up: Vec3 = [-sa * se, -ca * se, ce]; // right × forward
  return { forward, right, up };
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Direction (ENU, unit) → pixel position (x right, y down, pixel centres at +0.5). undefined when out of the projection. */
export function project(dir: Vec3, view: View, width: number, height: number): [number, number] | undefined {
  const out: [number, number] = [0, 0];
  return projectInto(out, projection(view, width, height), dir) ? out : undefined;
}

/** A view and an image size, for projecting many directions: the basis and constants of project(), once. */
export interface Projection {
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  k: number;
  edge: number;
  width: number;
  height: number;
}
export function projection(view: View, width: number, height: number): Projection {
  return { ...viewBasis(view), k: projectionK(view.fov), edge: rhoEdge(view.fov), width, height };
}
/** project() into `out`; false when out of the projection. */
export function projectInto(out: [number, number], p: Projection, dir: Vec3): boolean {
  const { k, edge, width, height } = p;
  const x = dot(dir, p.right),
    y = dot(dir, p.up);
  const lateral = Math.max(Math.hypot(x, y), 1e-300);
  // Beside the axis an arc cosine is off by up to 2 mas, a third of a pixel in the closest view.
  const theta = Math.atan2(lateral, dot(dir, p.forward));
  if (theta >= k * 0.5 * Math.PI * 0.999) return false;
  const rho = k * Math.tan(theta / k);
  const px = ((x / lateral) * rho) / edge,
    py = ((y / lateral) * rho) / edge;
  out[0] = ((px / (width / height)) * 0.5 + 0.5) * width;
  out[1] = (0.5 - py * 0.5) * height;
  return true;
}

/**
 * The pixels that may see a cap of an angular radius around `dir`: x, y, width and height into `out` at `at`; false
 * when there are none. Along any path inside the cap the projection stretches an angle by at most dρ/dθ = 1 + (ρ/k)² at
 * the angle farthest from the axis, which bounds the cap by a square around its centre. Conservative, not tight.
 */
export function capBounds(
  out: Int32Array,
  at: number,
  v: Projection & { readonly pixelAngle: number },
  dir: Vec3,
  radius: number,
): boolean {
  const { k, width, height, pixelAngle } = v;
  const c = dot(dir, v.forward),
    x = dot(dir, v.right),
    y = dot(dir, v.up),
    lateral = Math.hypot(x, y);
  const theta = Math.atan2(lateral, c),
    far = (theta + radius) / k;
  // The cone around the image: near the edge of the projection the square below grows without bound.
  if (theta > k * Math.atan((pixelAngle * Math.hypot(width, height)) / (2 * k)) + radius + pixelAngle) return false;
  let left = 0,
    top = 0,
    right = width,
    bottom = height;
  if (far < 0.499 * Math.PI) {
    const reach = (radius * (1 + Math.tan(far) ** 2)) / pixelAngle + 1;
    const scale = lateral ? (k * Math.tan(theta / k)) / (lateral * pixelAngle) : 0;
    const px = width / 2 + x * scale,
      py = height / 2 - y * scale;
    left = Math.max(0, Math.floor(px - reach));
    right = Math.min(width, Math.ceil(px + reach));
    top = Math.max(0, Math.floor(py - reach));
    bottom = Math.min(height, Math.ceil(py + reach));
    if (left >= right || top >= bottom) return false;
  }
  out[at] = left;
  out[at + 1] = top;
  out[at + 2] = right - left;
  out[at + 3] = bottom - top;
  return true;
}

/**
 * Joins the first `count` rectangles of `bounds` (x, y, width, height) wherever the one around two of them has no more
 * pixels than the two together. The largest comes first. Returns how many are left; they may still overlap.
 */
export function joinBounds(bounds: Int32Array, count: number): number {
  for (let i = 0; i < count; i++)
    for (let j = i + 1; j < count; j++) {
      const a = 4 * i,
        b = 4 * j;
      const x = Math.min(bounds[a]!, bounds[b]!),
        y = Math.min(bounds[a + 1]!, bounds[b + 1]!);
      const width = Math.max(bounds[a]! + bounds[a + 2]!, bounds[b]! + bounds[b + 2]!) - x;
      const height = Math.max(bounds[a + 1]! + bounds[a + 3]!, bounds[b + 1]! + bounds[b + 3]!) - y;
      if (width * height > bounds[a + 2]! * bounds[a + 3]! + bounds[b + 2]! * bounds[b + 3]!) continue;
      bounds[a] = x;
      bounds[a + 1] = y;
      bounds[a + 2] = width;
      bounds[a + 3] = height;
      count--;
      bounds.copyWithin(b, 4 * count, 4 * count + 4);
      // The wider one may now take in any of the others.
      i = -1;
      break;
    }
  for (let i = 1; i < count; i++)
    if (bounds[4 * i + 2]! * bounds[4 * i + 3]! > bounds[2]! * bounds[3]!)
      for (let k = 0; k < 4; k++) {
        const value = bounds[k]!;
        bounds[k] = bounds[4 * i + k]!;
        bounds[4 * i + k] = value;
      }
  return count;
}

/** Pixel position → direction: the ray the shaders trace through that point (viewDirection). */
export const unproject = (px: number, py: number, view: View, width: number, height: number): Vec3 =>
  unprojectInto([0, 0, 0], projection(view, width, height), px, py);
/** unproject() into `out`. */
export function unprojectInto(out: Vec3, p: Projection, px: number, py: number): Vec3 {
  const { forward, right, up, k, edge, width, height } = p;
  const nx = (px / width) * 2 - 1,
    ny = 1 - (py / height) * 2;
  const p0 = nx * (width / height) * edge,
    p1 = ny * edge;
  const rho = Math.hypot(p0, p1);
  const on = rho < 1e-300;
  const theta = k * Math.atan(rho / k);
  const s = on ? 0 : Math.sin(theta) / rho,
    c = on ? 1 : Math.cos(theta);
  for (let i = 0; i < 3; i++) out[i] = c * forward[i]! + s * (p0 * right[i]! + p1 * up[i]!);
  return out;
}

/** Angle between two directions, stable at every size: atan2(|a × b|, a · b). */
export function angleBetween(a: Vec3, b: Vec3) {
  const cx = a[1] * b[2] - a[2] * b[1],
    cy = a[2] * b[0] - a[0] * b[2],
    cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), dot(a, b));
}

/** Angular radius of a sphere of radius R whose centre is at distance d from the eye: asin(R/d). */
export const angularRadius = (radius: number, distance: number) => Math.asin(Math.min(1, radius / distance));
