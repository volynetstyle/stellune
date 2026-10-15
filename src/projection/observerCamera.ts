/**
 * Stellune observer camera: independent mathematical implementation.
 * Sky vectors use RIGHT-HANDED ENU: x=East, y=North, z=Up.
 * Azimuth is clockwise from North, altitude is positive above horizon.
 * All angles are radians. Screen coordinates are CSS px, origin top-left.
 *
 * Designed after a study of Stellarium Web Engine's decomposition into
 * observer, coordinate frames, view orientation, projection and navigation.
 * This code does not copy Stellarium's AGPL-licensed implementation.
 */

import {
  clamp,
  DEG,
  TAU,
  angleDifference,
  normalizeAnglePositive as wrap,
} from '../core/math/math.ts';
export { DEG, RAD } from '../core/math/math.ts';

import {
  dot,
  addScaled,
  scale,
  unit,
  angularSeparation,
  type V3,
} from '../core/math/tupleVector.ts';
export { unit, angularSeparation, type V3 } from '../core/math/tupleVector.ts';
import type { ProjectionKind } from './models.ts';
import { angularPlaneScale, axisFov } from './models.ts';
import { warpDisk, unwarpDisk } from './certificates/certified.ts';
import { naturalToStereo, naturalZoom, stereoToNatural, viewerDistance } from './natural.ts';
export type { ProjectionKind } from './models.ts';
const EPS = 1e-12;

export interface Observer {
  latitudeDeg: number;
  longitudeDeg: number; // east positive
  elevationMeters: number;
  utcUnixMs: number;
  pressureHPa?: number; // optional, used by astronomical/refraction adapter
}

export interface Viewport {
  width: number; // CSS pixels; not device pixels
  height: number;
  // Optional optical center shift for overlays and asymmetric UI.
  centerOffsetXPx?: number;
  centerOffsetYPx?: number;
  /** Eye-to-screen distance in CSS pixels for 'natural'; defaults to the CSS reference pixel. */
  viewingDistancePx?: number;
}

export interface CameraState {
  azimuthRad: number;
  altitudeRad: number;
  rollRad: number;
  /** Field of view along the SHORTER viewport axis, in radians. */
  fovRad: number;
  projection: ProjectionKind;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface ScreenProjection extends ScreenPoint {
  insideViewport: boolean;
  angularDistanceRad: number;
}

export interface AnchoredCamera {
  camera: CameraState;
  /** Angular miss in radians. Nonzero only at geometrically constrained poses. */
  residualRad: number;
  exact: boolean;
}

export function fromAltAz(azimuthRad: number, altitudeRad: number): V3 {
  const c = Math.cos(altitudeRad);
  return [c * Math.sin(azimuthRad), c * Math.cos(azimuthRad), Math.sin(altitudeRad)];
}

export function toAltAz(directionENU: V3): { azimuthRad: number; altitudeRad: number } {
  const [e, n, u] = unit(directionENU);
  return {
    azimuthRad: wrap(Math.atan2(e, n)),
    altitudeRad: Math.atan2(u, Math.hypot(e, n)),
  };
}

/**
 * Convert apparent equatorial coordinates OF DATE into local geometric ENU.
 * Use apparent local sidereal time from the same astronomy model as RA/Dec.
 * NOT for raw J2000/ICRF catalog RA/Dec: first apply astrometric corrections.
 */
export function equatorialOfDateToENU(
  rightAscensionRad: number,
  declinationRad: number,
  latitudeRad: number,
  localApparentSiderealRad: number,
): V3 {
  const H = localApparentSiderealRad - rightAscensionRad;
  const sD = Math.sin(declinationRad),
    cD = Math.cos(declinationRad);
  const sL = Math.sin(latitudeRad),
    cL = Math.cos(latitudeRad);
  return unit([
    -cD * Math.sin(H),
    sD * cL - cD * Math.cos(H) * sL,
    sD * sL + cD * Math.cos(H) * cL,
  ]);
}

export function fovXY(camera: CameraState, viewport: Viewport): { x: number; y: number } {
  if (!(
    Number.isFinite(viewport.width) &&
    Number.isFinite(viewport.height) &&
    viewport.width > 0 &&
    viewport.height > 0
  ))
    throw new RangeError('Invalid viewport');
  const a = viewport.width / viewport.height;
  const f = camera.fovRad;
  if (!(f > 0 && f < (camera.projection === 'perspective' ? Math.PI : TAU))) {
    throw new RangeError('FOV outside mathematical projection domain');
  }
  const viewer = viewportViewer(viewport);
  return a >= 1
    ? { x: axisFov(f, 1, a, camera.projection, viewer), y: f }
    : { x: f, y: axisFov(f, a, 1, camera.projection, viewer) };
}

export function basis(camera: CameraState): { right: V3; up: V3; forward: V3 } {
  const a = camera.azimuthRad,
    h = camera.altitudeRad,
    r = camera.rollRad;
  const f = fromAltAz(a, h);
  const right0: V3 = [Math.cos(a), -Math.sin(a), 0];
  const up0: V3 = [-Math.sin(a) * Math.sin(h), -Math.cos(a) * Math.sin(h), Math.cos(h)];
  const right = addScaled(scale(right0, Math.cos(r)), up0, Math.sin(r));
  const up = addScaled(scale(up0, Math.cos(r)), right0, -Math.sin(r));
  return { right, up, forward: f };
}

function principalPoint(v: Viewport): ScreenPoint {
  return { x: v.width / 2 + (v.centerOffsetXPx ?? 0), y: v.height / 2 + (v.centerOffsetYPx ?? 0) };
}

/** Eye distance in viewport half-heights. */
export function viewportViewer(viewport: Viewport) {
  return viewerDistance(viewport.height, viewport.viewingDistancePx);
}

/** Conformal zoom k of the natural projection for this camera and viewport. */
function naturalCameraZoom(camera: CameraState, viewport: Viewport) {
  return naturalZoom(fovXY(camera, viewport).y, 1, viewportViewer(viewport));
}

function planeScale(camera: CameraState, viewport: Viewport): number {
  const fovY = fovXY(camera, viewport).y;
  return (
    angularPlaneScale(
      fovY,
      camera.projection,
      viewport.width / viewport.height,
      viewportViewer(viewport),
    ) / (camera.projection === 'perspective' ? 1 : 2)
  );
}

/** Screen pixel -> unit direction in camera-local right/up/forward coordinates. */
export function screenToCameraRay(camera: CameraState, viewport: Viewport, p: ScreenPoint): V3 {
  const center = principalPoint(viewport);
  const nx = ((p.x - center.x) * 2) / viewport.width;
  const ny = ((center.y - p.y) * 2) / viewport.height;
  const a = viewport.width / viewport.height;
  const t = planeScale(camera, viewport);
  if (camera.projection === 'perspective') return unit([nx * a * t, ny * t, 1]);
  if (camera.projection === 'natural') {
    const viewer = viewportViewer(viewport);
    const [sx, sy] = naturalToStereo(
      (nx * a) / viewer,
      ny / viewer,
      naturalCameraZoom(camera, viewport),
    );
    const q = (sx * sx + sy * sy) / 4;
    return [sx / (1 + q), sy / (1 + q), (1 - q) / (1 + q)];
  }
  let px = nx * a,
    py = ny;
  if (camera.projection === 'certified') {
    const diagonal = Math.hypot(a, 1);
    const u = unwarpDisk(px / diagonal, py / diagonal);
    px = u[0] * diagonal;
    py = u[1] * diagonal;
  }
  const sx = 2 * px * t,
    sy = 2 * py * t;
  const q = (sx * sx + sy * sy) / 4;
  return [sx / (1 + q), sy / (1 + q), (1 - q) / (1 + q)];
}

/** Screen pixel -> observed ENU direction; external layer handles refraction and equatorial transforms. */
export function screenToSky(camera: CameraState, viewport: Viewport, p: ScreenPoint): V3 {
  const ray = screenToCameraRay(camera, viewport, p);
  const b = basis(camera);
  return unit(addScaled(addScaled(scale(b.right, ray[0]), b.up, ray[1]), b.forward, ray[2]));
}

/** Observed ENU direction -> CSS pixel; null at a projection's singularity/back hemisphere. */
export function skyToScreen(
  camera: CameraState,
  viewport: Viewport,
  directionENU: V3,
): ScreenProjection | null {
  const d = unit(directionENU),
    b = basis(camera);
  const rx = dot(d, b.right),
    ry = dot(d, b.up),
    rz = dot(d, b.forward);
  const denom = camera.projection === 'perspective' ? rz : 1 + rz;
  if (denom <= EPS) return null;
  const t = planeScale(camera, viewport),
    a = viewport.width / viewport.height;
  let px = rx / (denom * t),
    py = ry / (denom * t);
  if (camera.projection === 'natural') {
    const viewer = viewportViewer(viewport);
    const p = stereoToNatural(
      (2 * rx) / denom,
      (2 * ry) / denom,
      naturalCameraZoom(camera, viewport),
    );
    if (!p) return null;
    px = p[0] * viewer;
    py = p[1] * viewer;
  } else if (camera.projection === 'certified') {
    const diagonal = Math.hypot(a, 1);
    const p = warpDisk(px / diagonal, py / diagonal);
    px = p[0] * diagonal;
    py = p[1] * diagonal;
  }
  const nx = px / a,
    ny = py;
  const o = principalPoint(viewport);
  const x = o.x + (nx * viewport.width) / 2,
    y = o.y - (ny * viewport.height) / 2;
  return {
    x,
    y,
    insideViewport: x >= 0 && y >= 0 && x <= viewport.width && y <= viewport.height,
    angularDistanceRad: angularSeparation(d, b.forward),
  };
}

/**
 * Exact spherical anchor positioning for fixed-roll, horizon-aligned az/alt cameras.
 * At unusual positions near the poles or with a far-off-axis anchor, there may
 * be no solution without changing roll. In that case a best-effort solution
 * is returned and its residual is measured, rather than pretending exactness.
 */
export function pointSkyAtPixel(
  camera: CameraState,
  viewport: Viewport,
  directionENU: V3,
  pixel: ScreenPoint,
): AnchoredCamera {
  const target = unit(directionENU);
  const [x, y, z] = screenToCameraRay(camera, viewport, pixel);
  const sinR = Math.sin(camera.rollRad),
    cosR = Math.cos(camera.rollRad);
  const a = x * cosR - y * sinR;
  const b = x * sinR + y * cosR;
  const c = z;
  const R = Math.hypot(b, c),
    phi = Math.atan2(b, c);
  const old = camera.altitudeRad;
  const roots: number[] = [];
  if (R <= EPS && Math.abs(target[2]) <= 1e-10) roots.push(old);
  if (R > EPS && Math.abs(target[2]) <= R + 1e-13) {
    const q = Math.asin(clamp(target[2] / R, -1, 1));
    for (const base of [q - phi, Math.PI - q - phi])
      for (const n of [-1, 0, 1]) {
        const h = base + n * TAU;
        if (h >= -Math.PI / 2 - 1e-10 && h <= Math.PI / 2 + 1e-10)
          roots.push(clamp(h, -Math.PI / 2, Math.PI / 2));
      }
  }
  if (!roots.length) {
    // Nearest allowed altitude when the anchor cannot be achieved by yaw/pitch.
    for (const h of [
      -Math.PI / 2,
      Math.PI / 2,
      Math.atan2(c, b),
      Math.atan2(c, b) - Math.PI,
      Math.atan2(c, b) + Math.PI,
    ])
      if (h >= -Math.PI / 2 && h <= Math.PI / 2) roots.push(h);
  }
  const worldAz = Math.atan2(target[0], target[1]);
  let best: AnchoredCamera | null = null;
  let bestResidual = Infinity,
    bestMotion = Infinity;
  for (const h of roots) {
    const t = -b * Math.sin(h) + c * Math.cos(h);
    const azi =
      Math.hypot(target[0], target[1]) < EPS ? camera.azimuthRad : wrap(worldAz - Math.atan2(a, t));
    const candidate = { ...camera, azimuthRad: azi, altitudeRad: h };
    const actual = screenToSky(candidate, viewport, pixel);
    const residual = angularSeparation(actual, target);
    const motion = Math.abs(angleDifference(azi, camera.azimuthRad)) + Math.abs(h - old);
    if (
      residual < bestResidual - 1e-9 ||
      (Math.abs(residual - bestResidual) <= 1e-9 && motion < bestMotion)
    ) {
      bestResidual = residual;
      bestMotion = motion;
      best = { camera: candidate, residualRad: residual, exact: residual < 1e-8 };
    }
  }
  if (!best) throw new Error('No pointing solution');
  return best;
}

/** Stateless drag gesture. Always compute against gesture start, not previous update. */
export function panFrom(
  startCamera: CameraState,
  viewport: Viewport,
  down: ScreenPoint,
  now: ScreenPoint,
): AnchoredCamera {
  return pointSkyAtPixel(startCamera, viewport, screenToSky(startCamera, viewport, down), now);
}

/** Zoom by positive multiplicative scale; >1 means zoom IN. */
export function zoomAt(
  camera: CameraState,
  viewport: Viewport,
  pixel: ScreenPoint,
  scaleFactor: number,
): AnchoredCamera {
  if (!(Number.isFinite(scaleFactor) && scaleFactor > 0))
    throw new RangeError('Invalid zoom factor');
  const anchor = screenToSky(camera, viewport, pixel);
  const max = (camera.projection === 'perspective' ? 120 : 185) * DEG;
  const fovRad = clamp(camera.fovRad / scaleFactor, DEG / 3600, max);
  return pointSkyAtPixel({ ...camera, fovRad }, viewport, anchor, pixel);
}

/** View-direction lock for an object already resolved by the ephemeris layer. */
export function pointAt(camera: CameraState, observedDirectionENU: V3): CameraState {
  const direction = unit(observedDirectionENU);
  const { azimuthRad, altitudeRad } = toAltAz(direction);
  // Azimuth is undefined at a pole. Keep the previous meridian for continuity.
  return {
    ...camera,
    azimuthRad: Math.hypot(direction[0], direction[1]) < EPS ? camera.azimuthRad : azimuthRad,
    altitudeRad,
  };
}

/** Recover angular orientation from an orthonormal frame, including roll at a pole. */
export function cameraFromBasis(camera: CameraState, forward: V3, right: V3): CameraState {
  const pointing = pointAt(camera, forward);
  const zero = basis({ ...pointing, rollRad: 0 });
  return { ...pointing, rollRad: Math.atan2(dot(right, zero.up), dot(right, zero.right)) };
}

/** Minimal rotation of the whole frame; no fixed-horizon constraint or yaw singularity. */
export function pointSkyAtPixelFree(
  camera: CameraState,
  viewport: Viewport,
  directionENU: V3,
  pixel: ScreenPoint,
): AnchoredCamera {
  const from = screenToSky(camera, viewport, pixel),
    target = unit(directionENU),
    frame = basis(camera);
  const cross = (a: V3, b: V3): V3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  let axis = cross(from, target);
  const sine = Math.hypot(...axis);
  const cosine = clamp(dot(from, target), -1, 1);
  if (sine < EPS && cosine > 0)
    return { camera: { ...camera }, exact: true, residualRad: angularSeparation(from, target) };
  if (sine < EPS) {
    axis = cross(from, frame.up);
    if (Math.hypot(...axis) < EPS) axis = cross(from, frame.right);
  }
  axis = unit(axis);
  const angle = Math.atan2(sine, cosine),
    sin = Math.sin(angle),
    cos = Math.cos(angle);
  const rotate = (v: V3): V3 =>
    addScaled(addScaled(scale(v, cos), cross(axis, v), sin), axis, dot(axis, v) * (1 - cos));
  const result = cameraFromBasis(camera, rotate(frame.forward), rotate(frame.right));
  const residualRad = angularSeparation(screenToSky(result, viewport, pixel), target);
  return { camera: result, exact: residualRad < 1e-8, residualRad };
}

/** Angular cap is a conservative broad-phase cull bound. */
export function visibleCap(
  camera: CameraState,
  viewport: Viewport,
): {
  centerENU: V3;
  angularRadiusRad: number;
} {
  const corners = [
    { x: 0, y: 0 },
    { x: viewport.width, y: 0 },
    { x: viewport.width, y: viewport.height },
    { x: 0, y: viewport.height },
  ];
  const centerENU = basis(camera).forward;
  return {
    centerENU,
    angularRadiusRad: Math.max(
      ...corners.map((p) => angularSeparation(centerENU, screenToSky(camera, viewport, p))),
    ),
  };
}

export const DEFAULT_CAMERA: CameraState = {
  azimuthRad: 180 * DEG,
  altitudeRad: 35 * DEG,
  rollRad: 0,
  fovRad: 50 * DEG,
  projection: 'stereographic',
};
