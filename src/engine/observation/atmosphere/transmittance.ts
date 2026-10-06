import { PLANET_RADIUS_KM as R, ATMOSPHERE_TOP_RADIUS_KM as TOP } from './state.ts';
import { opticalDensities } from './optical.ts';
import type { CompiledOpticalAtmosphere } from './optical.ts';
import { spectralDistribution, SPECTRAL_WAVELENGTHS_NM } from '../spectrum.ts';

export function validateRay(radiusKm: number, mu: number) {
  if (
    !Number.isFinite(radiusKm) ||
    radiusKm < R ||
    radiusKm > TOP ||
    !Number.isFinite(mu) ||
    Math.abs(mu) > 1
  ) {
    throw new RangeError('A ray needs a radius inside the atmosphere and a cosine in [-1, 1].');
  }
}

export function rayIntersectsGround(radiusKm: number, mu: number): boolean {
  validateRay(radiusKm, mu);
  return mu < 0 && radiusKm * radiusKm * mu * mu > (radiusKm - R) * (radiusKm + R);
}

export function distanceToAtmosphereTopKm(radiusKm: number, mu: number): number {
  validateRay(radiusKm, mu);
  return Math.max(
    0,
    -radiusKm * mu + Math.sqrt(radiusKm * radiusKm * mu * mu + (TOP - radiusKm) * (TOP + radiusKm)),
  );
}

/** Horizon-concentrated Bruneton distance mapping. Coordinates are unit range, not texel UVs. */
export function transmittanceCoordinates(radiusKm: number, mu: number): readonly [number, number] {
  validateRay(radiusKm, mu);
  if (rayIntersectsGround(radiusKm, mu))
    throw new RangeError('Ground-intersecting rays are outside the LUT.');
  const H = Math.sqrt((TOP - R) * (TOP + R));
  const rho = Math.sqrt((radiusKm - R) * (radiusKm + R));
  const dMin = TOP - radiusKm;
  return [(distanceToAtmosphereTopKm(radiusKm, mu) - dMin) / (rho + H - dMin), rho / H];
}

export function transmittanceRay(x: number, y: number): readonly [number, number] {
  if (![x, y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
    throw new RangeError('LUT coordinates must be in [0, 1].');
  const H = Math.sqrt((TOP - R) * (TOP + R));
  const rho = H * y;
  const r = Math.sqrt(rho * rho + R * R);
  const d = TOP - r + x * (rho + H - TOP + r);
  const mu = x === 1 ? -rho / r : d === 0 ? 1 : ((TOP - r) * (TOP + r) - d * d) / (2 * r * d);
  return [r, Math.max(-1, Math.min(1, mu))];
}

/** Independent double-precision integration of density columns in km, with quadratic path steps. */
export function integrateDensityColumns(
  atmosphere: CompiledOpticalAtmosphere,
  radiusKm: number,
  mu: number,
  steps = 2048,
): readonly [number, number, number] {
  validateRay(radiusKm, mu);
  if (!Number.isInteger(steps) || steps < 1)
    throw new RangeError('Integration steps must be a positive integer.');
  const length = distanceToAtmosphereTopKm(radiusKm, mu);
  const columns = [0, 0, 0];
  for (let i = 0; i < steps; i++) {
    const a = length * (i / steps) ** 2;
    const b = length * ((i + 1) / steps) ** 2;
    const s = (a + b) / 2;
    const altitude = Math.max(
      0,
      Math.min(TOP - R, Math.sqrt(radiusKm ** 2 + s ** 2 + 2 * radiusKm * mu * s) - R),
    );
    const density = opticalDensities(atmosphere, altitude);
    columns[0]! += density.rayleigh * (b - a);
    columns[1]! += density.aerosol * (b - a);
    columns[2]! += density.ozone * (b - a);
  }
  return columns as [number, number, number];
}

export function spectralTransmittance(
  atmosphere: CompiledOpticalAtmosphere,
  radiusKm: number,
  mu: number,
  steps = 2048,
) {
  validateRay(radiusKm, mu);
  if (rayIntersectsGround(radiusKm, mu))
    return spectralDistribution('1', Array<number>(12).fill(0));
  const [r, a, o] = integrateDensityColumns(atmosphere, radiusKm, mu, steps);
  return spectralDistribution(
    '1',
    SPECTRAL_WAVELENGTHS_NM.map((wavelength) => {
      const beta = atmosphere.coefficients(wavelength);
      return Math.exp(
        -(r * beta.rayleighKmInverse + a * beta.aerosolKmInverse + o * beta.ozoneKmInverse),
      );
    }),
  );
}

/** Monochromatic 550 nm diagnostic, mag per vertical column; not an atmosphere input. */
export function extinction550Magnitude(atmosphere: CompiledOpticalAtmosphere): number {
  const [r, a, o] = integrateDensityColumns(atmosphere, R + atmosphere.state.observerAltitudeKm, 1);
  const b = atmosphere.coefficients(550);
  return (
    (2.5 / Math.LN10) * (r * b.rayleighKmInverse + a * b.aerosolKmInverse + o * b.ozoneKmInverse)
  );
}
