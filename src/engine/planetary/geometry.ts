import type {
  Ellipsoid,
  GeographicCoordinates,
  Intersectable,
  Intersection,
  Ray,
  RasterField,
} from './types.ts';
import type { Vec3 } from '../observation/units.ts';
import { normalize } from '../../shared/vector.ts';
import { sampleField, validateField } from './fields.ts';

export function geographic(point: Vec3): GeographicCoordinates {
  return {
    longitude: Math.atan2(point.y, point.x),
    latitude: Math.atan2(point.z, Math.hypot(point.x, point.y)),
  };
}

export function ellipsoidInterval(shape: Ellipsoid, ray: Ray): readonly [number, number] | null {
  const [rx, ry, rz] = shape.radiiMeters;
  const { origin: o, direction: d } = ray;

  const ox = o.x / rx;
  const oy = o.y / ry;
  const oz = o.z / rz;

  const dx = d.x / rx;
  const dy = d.y / ry;
  const dz = d.z / rz;

  const a = dx * dx + dy * dy + dz * dz;
  const b = ox * dx + oy * dy + oz * dz;
  const c = ox * ox + oy * oy + oz * oz - 1;

  const cx = oy * dz - oz * dy;
  const cy = oz * dx - ox * dz;
  const cz = ox * dy - oy * dx;
  const discriminant = a - (cx * cx + cy * cy + cz * cz);
  if (!(a > 0) || discriminant < 0) return null;

  const root = Math.sqrt(discriminant);

  // Numerically stable quadratic roots.
  const q = -b - (b >= 0 ? root : -root);

  const t0 = q === 0 ? -b / a : q / a;
  const t1 = q === 0 ? t0 : c / q;

  const entry = Math.max(ray.minimum ?? 0, Math.min(t0, t1));
  const exit = Math.min(ray.maximum ?? Infinity, Math.max(t0, t1));

  return exit >= entry ? [entry, exit] : null;
}

export function ellipsoidNormal(shape: Ellipsoid, point: Vec3): Vec3 {
  const r = shape.radiiMeters;
  return normalize({ x: point.x / r[0] ** 2, y: point.y / r[1] ** 2, z: point.z / r[2] ** 2 });
}

export function createShape(shape: Ellipsoid, height?: RasterField): Intersectable {
  const [rx, ry, rz] = shape.radiiMeters;

  if (
    !Number.isFinite(rx) ||
    rx <= 0 ||
    !Number.isFinite(ry) ||
    ry <= 0 ||
    !Number.isFinite(rz) ||
    rz <= 0
  ) {
    throw new RangeError('Ellipsoid radii must be positive metres.');
  }

  if (height) {
    validateField(height);

    if (height.semantic !== 'height') {
      throw new RangeError('Geometry requires a height field.');
    }
    if (height.mapping.latitudeType === 'planetographic' && rx !== ry)
      throw new RangeError('Planetographic fields require an ellipsoid of revolution.');
  }

  const minRadius = Math.min(rx, ry, rz);
  const polarRatio = rz / rx;
  const datumRadius = height?.datum!.radiusMeters ?? 0;

  // Bilinear samples stay between the global height extrema.
  let minimumHeight = Infinity;
  let maximumHeight = -Infinity;

  if (height) {
    for (const value of height.values) {
      if (value > maximumHeight) maximumHeight = value;
      if (value < minimumHeight) minimumHeight = value;
    }
    if (!(datumRadius + minimumHeight > 0)) {
      throw new RangeError('Height field must define positive radial distances.');
    }
  }

  const terrainRadius = datumRadius + maximumHeight;
  const constantHeight = height && minimumHeight === maximumHeight;
  const invBx = 1 / (height ? terrainRadius : rx);
  const invBy = 1 / (height ? terrainRadius : ry);
  const invBz = 1 / (height ? terrainRadius : rz);

  // Reused by synchronous field samples.
  const sampleCoordinates = {
    longitude: 0,
    latitude: 0,
  };

  function distanceXYZ(x: number, y: number, z: number): number {
    const horizontal = Math.hypot(x, y);
    const radius = Math.hypot(horizontal, z);

    // Preserve the original center behavior.
    if (radius === 0) return -minRadius;

    sampleCoordinates.longitude = Math.atan2(y, x);
    sampleCoordinates.latitude = Math.atan2(z, horizontal);

    return radius - (datumRadius + sampleField(height!, sampleCoordinates, 0, polarRatio));
  }

  return {
    intersect(ray): Intersection | null {
      const { origin, direction } = ray;

      const { x: ox, y: oy, z: oz } = origin;
      const { x: dx, y: dy, z: dz } = direction;

      // Ray against precomputed bounding ellipsoid.
      const x = ox * invBx;
      const y = oy * invBy;
      const z = oz * invBz;

      const vx = dx * invBx;
      const vy = dy * invBy;
      const vz = dz * invBz;

      const a = vx * vx + vy * vy + vz * vz;
      const b = x * vx + y * vy + z * vz;
      const c = x * x + y * y + z * z - 1;

      const cx = y * vz - z * vy;
      const cy = z * vx - x * vz;
      const cz = x * vy - y * vx;
      const discriminant = a - (cx * cx + cy * cy + cz * cz);

      if (!(a > 0) || discriminant < 0) {
        return null;
      }

      const root = Math.sqrt(discriminant);
      const q = -b - (b >= 0 ? root : -root);

      const first = q === 0 ? -b / a : q / a;
      const second = q === 0 ? first : c / q;

      const start = Math.max(ray.minimum ?? 0, Math.min(first, second));

      const end = Math.min(ray.maximum ?? Infinity, Math.max(first, second));

      if (end < start) return null;

      let t = start;

      if (!height || constantHeight) {
        // Select a surface root, since clipped interval endpoints may be inside.
        const entry = Math.min(first, second);
        const exit = Math.max(first, second);
        const minimum = ray.minimum ?? 0;
        const maximum = ray.maximum ?? Infinity;
        t = entry >= minimum ? entry : exit;
        if (!(t >= minimum && t <= maximum)) return null;
      } else {
        const steps = 256;
        const step = (end - start) / steps;

        const distanceAt = (t: number): number =>
          distanceXYZ(ox + dx * t, oy + dy * t, oz + dz * t);

        let previous = distanceAt(start);
        let found = Math.abs(previous) < 0.01;

        for (let i = 1; i <= steps && !found; i++) {
          const next = start + step * i;
          const current = distanceAt(next);

          if (previous * current <= 0) {
            let lo = start + step * (i - 1);
            let hi = next;
            let sign = previous;

            for (let j = 0; j < 32; j++) {
              const mid = (lo + hi) * 0.5;
              const value = distanceAt(mid);

              if (sign * value <= 0) {
                hi = mid;
              } else {
                lo = mid;
                sign = value;
              }
            }

            t = (lo + hi) * 0.5;
            found = true;
          }

          previous = current;
        }

        if (!found) return null;
      }

      const px = ox + dx * t;
      const py = oy + dy * t;
      const pz = oz + dz * t;

      const point: Vec3 = {
        x: px,
        y: py,
        z: pz,
      };

      let normal: Vec3;

      if (constantHeight) {
        normal = normalize(point);
      } else if (height) {
        const epsilon = Math.max(0.1, minRadius * 1e-6);

        const invStep = 1 / (2 * epsilon);

        const gx =
          (distanceXYZ(px + epsilon, py, pz) - distanceXYZ(px - epsilon, py, pz)) * invStep;

        const gy =
          (distanceXYZ(px, py + epsilon, pz) - distanceXYZ(px, py - epsilon, pz)) * invStep;

        const gz =
          (distanceXYZ(px, py, pz + epsilon) - distanceXYZ(px, py, pz - epsilon)) * invStep;

        normal = normalize({
          x: gx,
          y: gy,
          z: gz,
        });
      } else {
        normal = ellipsoidNormal(shape, point);
      }

      return {
        distance: t,
        point,
        normal,
        coordinates: geographic(point),
      };
    },
  };
}
