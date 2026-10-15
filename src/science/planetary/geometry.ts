import type {
  Ellipsoid,
  GeographicCoordinates,
  Intersectable,
  Intersection,
  Ray,
  RasterField,
} from './types.ts';
import type { Vec3 } from '../../core/units/index.ts';
import { add, dot, length, normalize, scale } from '../../core/math/vector.ts';
import { sampleField, validateField } from './fields.ts';

export function geographic(point: Vec3): GeographicCoordinates {
  return {
    longitude: Math.atan2(point.y, point.x),
    latitude: Math.atan2(point.z, Math.hypot(point.x, point.y)),
  };
}
export function ellipsoidInterval(shape: Ellipsoid, ray: Ray): readonly [number, number] | null {
  const r = shape.radiiMeters;
  const o = { x: ray.origin.x / r[0], y: ray.origin.y / r[1], z: ray.origin.z / r[2] },
    d = { x: ray.direction.x / r[0], y: ray.direction.y / r[1], z: ray.direction.z / r[2] };
  const a = dot(d, d),
    b = dot(o, d),
    c = dot(o, o) - 1,
    discriminant = b * b - a * c;
  if (!(a > 0) || discriminant < 0) return null;
  const root = Math.sqrt(discriminant),
    q = -b - (b >= 0 ? root : -root);
  const first = q === 0 ? -b / a : q / a,
    second = q === 0 ? first : c / q;
  const entry = Math.max(ray.minimum ?? 0, Math.min(first, second)),
    exit = Math.min(ray.maximum ?? Infinity, Math.max(first, second));
  return exit >= entry ? [entry, exit] : null;
}
export function ellipsoidNormal(shape: Ellipsoid, point: Vec3): Vec3 {
  const r = shape.radiiMeters;
  return normalize({ x: point.x / r[0] ** 2, y: point.y / r[1] ** 2, z: point.z / r[2] ** 2 });
}
export function createShape(shape: Ellipsoid, height?: RasterField): Intersectable {
  if (shape.radiiMeters.some((v) => !Number.isFinite(v) || v <= 0))
    throw new RangeError('Ellipsoid radii must be positive metres.');
  if (height) {
    validateField(height);
    if (height.semantic !== 'height') throw new RangeError('Geometry requires a height field.');
  }
  const r = shape.radiiMeters,
    polarRatio = r[2] / r[0];
  let maximumHeight = 0;
  if (height)
    for (const h of height.values)
      maximumHeight = Math.max(maximumHeight, h + height.datum!.radiusMeters - Math.min(...r));
  const bounds: Ellipsoid = {
    radiiMeters: [r[0] + maximumHeight, r[1] + maximumHeight, r[2] + maximumHeight],
  };
  const distance = (point: Vec3) => {
    if (length(point) === 0) return -Math.min(...r);
    const coordinates = geographic(point),
      n = normalize(point);
    const radius = 1 / Math.sqrt((n.x / r[0]) ** 2 + (n.y / r[1]) ** 2 + (n.z / r[2]) ** 2);
    const terrain = height
      ? sampleField(height, coordinates, 0, polarRatio) + height.datum!.radiusMeters
      : radius;
    return length(point) - terrain;
  };
  return {
    intersect(ray): Intersection | null {
      const interval = ellipsoidInterval(height ? bounds : shape, ray);
      if (!interval) return null;
      let t = interval[0];
      if (!height) {
        if (distance(ray.origin) < 0) t = interval[1];
      } else {
        // Bounded root search retains mountains in the silhouette and rays originating below terrain.
        const steps = 256,
          start = interval[0],
          end = interval[1];
        let previous = distance(add(ray.origin, scale(ray.direction, start))),
          found = false;
        if (Math.abs(previous) < 0.01) found = true;
        for (let i = 1; i <= steps && !found; i++) {
          const next = start + ((end - start) * i) / steps,
            current = distance(add(ray.origin, scale(ray.direction, next)));
          if (previous * current <= 0) {
            let lo = start + ((end - start) * (i - 1)) / steps,
              hi = next,
              sign = previous;
            for (let j = 0; j < 32; j++) {
              const mid = (lo + hi) / 2,
                value = distance(add(ray.origin, scale(ray.direction, mid)));
              if (sign * value <= 0) hi = mid;
              else {
                lo = mid;
                sign = value;
              }
            }
            t = (lo + hi) / 2;
            found = true;
          }
          previous = current;
        }
        if (!found) return null;
      }
      const point = add(ray.origin, scale(ray.direction, t));
      let normal = ellipsoidNormal(shape, point);
      if (height) {
        const epsilon = Math.max(0.1, Math.min(...r) * 1e-6),
          gradient = (axis: 'x' | 'y' | 'z') => {
            const plus = { ...point, [axis]: point[axis] + epsilon },
              minus = { ...point, [axis]: point[axis] - epsilon };
            return (distance(plus) - distance(minus)) / (2 * epsilon);
          };
        normal = normalize({ x: gradient('x'), y: gradient('y'), z: gradient('z') });
      }
      return { distance: t, point, normal, coordinates: geographic(point) };
    },
  };
}
