import type { Vec3 } from '../../core/units/index.ts';

export interface Sphere {
  readonly center: Vec3;
  readonly radius: number;
}
export interface DiscOcclusion {
  readonly sourceAngularRadius: number;
  readonly occluderAngularRadius: number;
  readonly separation: number;
  readonly sunlightVisibleFraction: number;
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

/** Exact planar circle intersection area; also handles containment and tangency. */
export function circleOverlapArea(radiusA: number, radiusB: number, separation: number): number {
  if (
    !Number.isFinite(radiusA) ||
    !Number.isFinite(radiusB) ||
    !Number.isFinite(separation) ||
    radiusA < 0 ||
    radiusB < 0 ||
    separation < 0
  )
    throw new RangeError('Circle radii and separation must be nonnegative and finite.');
  if (radiusA === 0 || radiusB === 0 || separation >= radiusA + radiusB) return 0;
  if (separation <= Math.abs(radiusA - radiusB)) return Math.PI * Math.min(radiusA, radiusB) ** 2;
  const squareA = radiusA * radiusA;
  const squareB = radiusB * radiusB;
  const squareD = separation * separation;
  const angleA = Math.acos(clampUnit((squareD + squareA - squareB) / (2 * separation * radiusA)));
  const angleB = Math.acos(clampUnit((squareD + squareB - squareA) / (2 * separation * radiusB)));
  const triangle = Math.sqrt(
    Math.max(
      0,
      (-separation + radiusA + radiusB) *
        (separation + radiusA - radiusB) *
        (separation - radiusA + radiusB) *
        (separation + radiusA + radiusB),
    ),
  );
  return Math.max(
    0,
    Math.min(
      Math.PI * Math.min(squareA, squareB),
      squareA * angleA + squareB * angleB - triangle / 2,
    ),
  );
}

/** Uniform-emitter angular disc approximation: all input angles in radians. No limb darkening. */
export function discVisibility(
  sourceAngularRadius: number,
  occluderAngularRadius: number,
  separation: number,
): number {
  const overlap = circleOverlapArea(sourceAngularRadius, occluderAngularRadius, separation);
  if (sourceAngularRadius === 0) return separation < occluderAngularRadius ? 0 : 1;
  return Math.max(0, Math.min(1, 1 - overlap / (Math.PI * sourceAngularRadius ** 2)));
}

/**
 * Generic geometric visibility from a point: Sun/Moon, Sun/Earth, or any sphere pair.
 * Centers and radii must share one frame and length unit. Angular discs are treated as
 * planar circles, accurate for the small apparent diameters of astronomical eclipses.
 * Atmospheric refraction, solar limb darkening and Earth's atmospheric halo are omitted.
 */
export function sphereOcclusion(observer: Vec3, source: Sphere, occluder: Sphere): DiscOcclusion {
  validateSphereGeometry(observer, source, occluder);
  const sx = source.center.x - observer.x;
  const sy = source.center.y - observer.y;
  const sz = source.center.z - observer.z;
  const ox = occluder.center.x - observer.x;
  const oy = occluder.center.y - observer.y;
  const oz = occluder.center.z - observer.z;
  const sourceDistance = Math.hypot(sx, sy, sz);
  const occluderDistance = Math.hypot(ox, oy, oz);
  if (sourceDistance === 0 || sourceDistance <= source.radius)
    throw new RangeError('Observer must lie outside the emitting sphere.');
  const sourceAngularRadius = Math.asin(source.radius / sourceDistance);
  if (occluderDistance <= occluder.radius && occluder.radius > 0) {
    return {
      sourceAngularRadius,
      occluderAngularRadius: Math.PI / 2,
      separation: 0,
      sunlightVisibleFraction: 0,
    };
  }
  const occluderAngularRadius =
    occluderDistance === 0 ? 0 : Math.asin(occluder.radius / occluderDistance);
  const separation =
    occluderDistance === 0
      ? Math.PI
      : Math.acos(clampUnit((sx * ox + sy * oy + sz * oz) / (sourceDistance * occluderDistance)));
  const inFront = occluderDistance - occluder.radius < sourceDistance - source.radius;
  return {
    sourceAngularRadius,
    occluderAngularRadius,
    separation,
    sunlightVisibleFraction: inFront
      ? discVisibility(sourceAngularRadius, occluderAngularRadius, separation)
      : 1,
  };
}

/** Scalar fast path for render sampling where only the unoccluded fraction is needed. */
export function sphereVisibility(observer: Vec3, source: Sphere, occluder: Sphere): number {
  validateSphereGeometry(observer, source, occluder);
  const sx = source.center.x - observer.x;
  const sy = source.center.y - observer.y;
  const sz = source.center.z - observer.z;
  const ox = occluder.center.x - observer.x;
  const oy = occluder.center.y - observer.y;
  const oz = occluder.center.z - observer.z;
  const sourceDistance = Math.hypot(sx, sy, sz);
  const occluderDistance = Math.hypot(ox, oy, oz);
  if (sourceDistance === 0 || sourceDistance <= source.radius)
    throw new RangeError('Observer must lie outside the emitting sphere.');
  if (occluderDistance <= occluder.radius && occluder.radius > 0) return 0;
  const inFront = occluderDistance - occluder.radius < sourceDistance - source.radius;
  if (!inFront) return 1;
  const sourceAngularRadius = Math.asin(source.radius / sourceDistance);
  const occluderAngularRadius =
    occluderDistance === 0 ? 0 : Math.asin(occluder.radius / occluderDistance);
  const separation =
    occluderDistance === 0
      ? Math.PI
      : Math.acos(clampUnit((sx * ox + sy * oy + sz * oz) / (sourceDistance * occluderDistance)));
  return discVisibility(sourceAngularRadius, occluderAngularRadius, separation);
}

function validateSphereGeometry(observer: Vec3, source: Sphere, occluder: Sphere) {
  if (
    !Number.isFinite(observer.x) ||
    !Number.isFinite(observer.y) ||
    !Number.isFinite(observer.z) ||
    !Number.isFinite(source.center.x) ||
    !Number.isFinite(source.center.y) ||
    !Number.isFinite(source.center.z) ||
    !Number.isFinite(occluder.center.x) ||
    !Number.isFinite(occluder.center.y) ||
    !Number.isFinite(occluder.center.z) ||
    !Number.isFinite(source.radius) ||
    !Number.isFinite(occluder.radius) ||
    source.radius < 0 ||
    occluder.radius < 0
  )
    throw new RangeError('Sphere geometry must be finite with nonnegative radii.');
}

export function sunlightVisibility(observer: Vec3, sun: Sphere, blocker: Sphere): number {
  return sphereOcclusion(observer, sun, blocker).sunlightVisibleFraction;
}
/** Conservative eclipse broad phase for a finite surface around origin.
 * Expanded angular bounds retain limb-only eclipses while skipping disjoint discs. */
export function sphereMayOcclude(
  origin: { x: number; y: number; z: number },
  source: { center: { x: number; y: number; z: number }; radius: number },
  blocker: { center: { x: number; y: number; z: number }; radius: number },
  originRadius = 0,
): boolean {
  const sx = source.center.x - origin.x,
    sy = source.center.y - origin.y,
    sz = source.center.z - origin.z;
  const bx = blocker.center.x - origin.x,
    by = blocker.center.y - origin.y,
    bz = blocker.center.z - origin.z;
  const sl = Math.hypot(sx, sy, sz),
    bl = Math.hypot(bx, by, bz);
  if (sl <= originRadius || bl - blocker.radius - originRadius >= sl + source.radius) return false;
  if (bl <= blocker.radius + originRadius) return true;
  const dot = sx * bx + sy * by + sz * bz;
  if (dot <= 0) return false;
  const angularBound =
    Math.asin(Math.min(1, (source.radius + originRadius) / sl)) +
    Math.asin(Math.min(1, (blocker.radius + originRadius) / bl));
  return dot / (sl * bl) >= Math.cos(angularBound);
}
