import { spectralDistribution } from '../observation/spectrum.ts';
import type {
  Intersectable,
  MediumContext,
  ParticipatingMedium,
  Ray,
  RingMedium,
} from './types.ts';
import { add, length, scale } from '../../shared/vector.ts';
import { geographic } from './geometry.ts';
import { phaseFunction, ringOpticalDepth } from './media.ts';
import { solarDiscDirections } from './illumination.ts';
import { isValidRingProfile, validateFraction } from './validation.ts';

export function ringIntersection(ring: RingMedium, ray: Ray): number | null {
  if (Math.abs(ray.direction.z) < 1e-12) return null;
  const t = -ray.origin.z / ray.direction.z;
  if (t < (ray.minimum ?? 0) || t > (ray.maximum ?? Infinity)) return null;
  const point = add(ray.origin, scale(ray.direction, t)),
    radius = Math.hypot(point.x, point.y);
  return radius >= ring.innerRadiusMeters && radius <= ring.outerRadiusMeters ? t : null;
}
export function ringRayDepth(ring: RingMedium, ray: Ray): number {
  const distance = ringIntersection(ring, ray);
  if (distance !== null) {
    const point = add(ray.origin, scale(ray.direction, distance)),
      radius = Math.hypot(point.x, point.y),
      normal = ringOpticalDepth(ring.profile, radius);
    return (
      normal /
      Math.max(
        (2 * ring.halfThicknessMeters) / (2 * ring.outerRadiusMeters),
        Math.abs(ray.direction.z),
      )
    );
  }
  // A ray within the finite slab may run through the rings without crossing z=0.
  if (Math.abs(ray.direction.z) > 1e-12 || Math.abs(ray.origin.z) > ring.halfThicknessMeters)
    return 0;
  const a = ray.direction.x ** 2 + ray.direction.y ** 2,
    b = ray.origin.x * ray.direction.x + ray.origin.y * ray.direction.y,
    discriminant =
      b * b - a * (ray.origin.x ** 2 + ray.origin.y ** 2 - ring.outerRadiusMeters ** 2);
  if (discriminant < 0 || a === 0) return 0;
  const start = Math.max(ray.minimum ?? 0, (-b - Math.sqrt(discriminant)) / a),
    end = Math.min(ray.maximum ?? Infinity, (-b + Math.sqrt(discriminant)) / a);
  if (end <= start) return 0;
  let depth = 0;
  for (let i = 0; i < 128; i++) {
    const point = add(ray.origin, scale(ray.direction, start + ((i + 0.5) * (end - start)) / 128));
    depth +=
      (ringOpticalDepth(ring.profile, Math.hypot(point.x, point.y)) * (end - start)) /
      (128 * 2 * ring.halfThicknessMeters);
  }
  return depth;
}
export function createRingMedium(ring: RingMedium, opaque?: Intersectable): ParticipatingMedium {
  validateFraction(ring.singleScatteringAlbedo);
  if (
    ![
      ring.outerRadiusMeters,
      ring.innerRadiusMeters,
      ring.halfThicknessMeters,
      ring.asymmetry,
    ].every(Number.isFinite) ||
    !(
      ring.outerRadiusMeters > ring.innerRadiusMeters &&
      ring.innerRadiusMeters > 0 &&
      ring.halfThicknessMeters > 0 &&
      Math.abs(ring.asymmetry) < 1
    ) ||
    ring.profile.length < 2 ||
    !isValidRingProfile(ring.profile)
  )
    throw new RangeError('Invalid radial ring profile.');
  return {
    transmittance: (ray) =>
      spectralDistribution('1', Array<number>(12).fill(Math.exp(-ringRayDepth(ring, ray)))),
    scattering(ctx: MediumContext) {
      const distance = ringIntersection(ring, ctx.ray),
        values = Array<number>(12).fill(0);
      if (distance === null) return spectralDistribution('W m^-2 sr^-1 nm^-1', values);
      const point = add(ctx.ray.origin, scale(ctx.ray.direction, distance)),
        depth = ringOpticalDepth(ring.profile, Math.hypot(point.x, point.y)),
        mu = Math.max(1e-8, Math.abs(ctx.ray.direction.z));
      for (const incoming of solarDiscDirections(ctx.illumination, point)) {
        const ray = {
          origin: add(point, scale(incoming, 0.01)),
          direction: incoming,
          maximum: length(ctx.illumination.center),
        };
        if (opaque?.intersect(ray)) continue;
        if (ctx.blockers?.some((geometry) => geometry.intersect(ray))) continue;
        const mu0 = Math.max(1e-8, Math.abs(incoming.z)),
          sameSide = incoming.z * -ctx.ray.direction.z > 0;
        const integral = sameSide
          ? -Math.expm1(-depth * (1 / mu + 1 / mu0)) / (1 + mu / mu0)
          : Math.abs(mu0 - mu) < 1e-6
            ? (depth * Math.exp(-depth / mu)) / mu
            : (mu0 * (Math.exp(-depth / mu0) - Math.exp(-depth / mu))) / (mu0 - mu);
        const cosine =
            incoming.x * ctx.ray.direction.x +
            incoming.y * ctx.ray.direction.y +
            incoming.z * ctx.ray.direction.z,
          phase = phaseFunction('henyey-greenstein', cosine, ring.asymmetry);
        for (let b = 0; b < 12; b++)
          values[b]! +=
            (ctx.illumination.spectralIrradiance.values[b]! *
              ring.singleScatteringAlbedo.values[b]! *
              phase *
              Math.max(0, integral)) /
            ctx.illumination.samples;
      }
      return spectralDistribution('W m^-2 sr^-1 nm^-1', values);
    },
  };
}
export function ringShape(ring: RingMedium): Intersectable {
  return {
    intersect(ray) {
      const distance = ringIntersection(ring, ray);
      if (distance === null) return null;
      const point = add(ray.origin, scale(ray.direction, distance));
      return { distance, point, normal: { x: 0, y: 0, z: 1 }, coordinates: geographic(point) };
    },
  };
}
