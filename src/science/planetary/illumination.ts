import { solarSpectrum } from '../radiometry/sources.ts';
import { ASTRONOMICAL_UNIT_METERS } from '../../core/units/index.ts';
import type { Vec3 } from '../../core/units/index.ts';
import type { SolarIllumination } from './types.ts';
import { add, cross, length, normalize, scale, sub } from '../../core/math/vector.ts';

export const NOMINAL_SOLAR_RADIUS_METERS = 695_700_000;
export const TOTAL_SOLAR_IRRADIANCE_AT_1AU = 1361;
export function solarIrradiance(distanceMeters: number): number {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= NOMINAL_SOLAR_RADIUS_METERS)
    throw new RangeError('Observer must lie outside the Sun.');
  return TOTAL_SOLAR_IRRADIANCE_AT_1AU * (ASTRONOMICAL_UNIT_METERS / distanceMeters) ** 2;
}
export function createSolarIllumination(center: Vec3, samples = 8): SolarIllumination {
  if (!Number.isInteger(samples) || samples < 1 || samples > 256)
    throw new RangeError('Invalid solar disc quadrature.');
  const distance = length(center);
  solarIrradiance(distance);
  return {
    center,
    radiusMeters: NOMINAL_SOLAR_RADIUS_METERS,
    samples,
    spectralIrradiance: solarSpectrum(distance / ASTRONOMICAL_UNIT_METERS),
  };
}
/** Equal solid-angle Fibonacci quadrature over the actual solar cap. Irradiance weights sum to one. */
export function solarDiscDirections(light: SolarIllumination, point: Vec3): readonly Vec3[] {
  const offset = sub(light.center, point),
    distance = length(offset),
    axis = normalize(offset),
    tangent = normalize(
      cross(axis, Math.abs(axis.z) < 0.9 ? { x: 0, y: 0, z: 1 } : { x: 0, y: 1, z: 0 }),
    ),
    bitangent = cross(axis, tangent);
  const cosRadius = Math.sqrt(Math.max(0, 1 - (light.radiusMeters / distance) ** 2));
  return Array.from({ length: light.samples }, (_, i) => {
    const cosine = 1 - ((1 - cosRadius) * (i + 0.5)) / light.samples,
      sine = Math.sqrt(1 - cosine * cosine),
      phi = i * 2.399963229728653;
    return add(
      scale(axis, cosine),
      add(scale(tangent, sine * Math.cos(phi)), scale(bitangent, sine * Math.sin(phi))),
    );
  });
}
