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
  const ca = Math.cos(view.azimuth), sa = Math.sin(view.azimuth), ce = Math.cos(view.elevation), se = Math.sin(view.elevation);
  const forward: Vec3 = [sa * ce, ca * ce, se];
  const right: Vec3 = [ca, -sa, 0];
  const up: Vec3 = [-sa * se, -ca * se, ce]; // right × forward
  return { forward, right, up };
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Direction (ENU, unit) → pixel position (x right, y down, pixel centres at +0.5). undefined when out of the projection. */
export function project(dir: Vec3, view: View, width: number, height: number): [number, number] | undefined {
  const { forward, right, up } = viewBasis(view);
  const k = projectionK(view.fov);
  const theta = Math.acos(Math.max(-1, Math.min(1, dot(dir, forward))));
  if (theta >= k * 0.5 * Math.PI * 0.999) return undefined;
  const rho = k * Math.tan(theta / k);
  const x = dot(dir, right), y = dot(dir, up);
  const lateral = Math.max(Math.hypot(x, y), 1e-300);
  const edge = rhoEdge(view.fov);
  const px = ((x / lateral) * rho) / edge, py = ((y / lateral) * rho) / edge;
  return [((px / (width / height)) * 0.5 + 0.5) * width, (0.5 - py * 0.5) * height];
}

/** Pixel position → direction: the ray the shaders trace through that point (viewDirection). */
export function unproject(px: number, py: number, view: View, width: number, height: number): Vec3 {
  const { forward, right, up } = viewBasis(view);
  const k = projectionK(view.fov);
  const edge = rhoEdge(view.fov);
  const nx = (px / width) * 2 - 1, ny = 1 - (py / height) * 2;
  const p0 = nx * (width / height) * edge, p1 = ny * edge;
  const rho = Math.hypot(p0, p1);
  if (rho < 1e-300) return forward;
  const theta = k * Math.atan(rho / k);
  const s = Math.sin(theta) / rho, c = Math.cos(theta);
  return [0, 1, 2].map((i) => c * forward[i]! + s * (p0 * right[i]! + p1 * up[i]!)) as Vec3;
}

/** Angle between two directions, stable at every size: atan2(|a × b|, a · b). */
export function angleBetween(a: Vec3, b: Vec3) {
  const cx = a[1] * b[2] - a[2] * b[1], cy = a[2] * b[0] - a[0] * b[2], cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), dot(a, b));
}

/** Angular radius of a sphere of radius R whose centre is at distance d from the eye: asin(R/d). */
export const angularRadius = (radius: number, distance: number) => Math.asin(Math.min(1, radius / distance));

export interface Viewing {
  /** Diagonal of the physical screen, inches. */
  diagonalInches: number;
  /** Eye to screen, centimetres. */
  eyeDistanceCm: number;
  /** The whole screen and the image on it, in the same (CSS) pixels. */
  screenWidth: number;
  screenHeight: number;
  imageHeight: number;
}

/**
 * The vertical FOV at which the image is a window: every direction appears under the angle it has in the sky, so
 * the Moon on the screen covers the same half degree of the retina as the Moon itself. FOV = 2·atan(H / 2D), H the
 * image's physical height. Exact at the image centre; a rectilinear window is exact everywhere, which this is while
 * FOV ≤ 60° (projectionK = 1).
 */
export function naturalFov(v: Viewing) {
  const screenHeightCm = (v.diagonalInches * 2.54) / Math.hypot(v.screenWidth / v.screenHeight, 1);
  const imageHeightCm = screenHeightCm * (v.imageHeight / v.screenHeight);
  return 2 * Math.atan(imageHeightCm / (2 * v.eyeDistanceCm));
}
