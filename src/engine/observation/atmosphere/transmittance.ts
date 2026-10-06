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
  const columns = [0, 0, 0];
  integrateDensityColumnsInto(atmosphere, radiusKm, mu, steps, columns);
  return columns as [number, number, number];
}

/** Allocation-free counterpart for render and integration loops with caller-owned storage. */
export function integrateDensityColumnsInto(
  atmosphere: CompiledOpticalAtmosphere,
  radiusKm: number,
  mu: number,
  steps: number,
  columns: Float64Array | number[],
): void {
  validateRay(radiusKm, mu);
  if (!Number.isInteger(steps) || steps < 1)
    throw new RangeError('Integration steps must be a positive integer.');
  if (columns.length < 3) throw new RangeError('Density column storage needs three values.');
  const length = Math.max(
    0,
    -radiusKm * mu + Math.sqrt(radiusKm * radiusKm * mu * mu + (TOP - radiusKm) * (TOP + radiusKm)),
  );
  const molecularScaleHeight = atmosphere.molecularScaleHeightKm;
  const aerosolScaleHeight = atmosphere.state.aerosolScaleHeightKm;
  let rayleighColumn = 0;
  let aerosolColumn = 0;
  let ozoneColumn = 0;
  for (let i = 0; i < steps; i++) {
    const a = length * (i / steps) ** 2;
    const b = length * ((i + 1) / steps) ** 2;
    const s = (a + b) / 2;
    let altitude = Math.sqrt(radiusKm * radiusKm + s * s + 2 * radiusKm * mu * s) - R;
    altitude = Math.max(0, Math.min(TOP - R, altitude));
    const segment = b - a;
    rayleighColumn += Math.exp(-altitude / molecularScaleHeight) * segment;
    aerosolColumn += Math.exp(-altitude / aerosolScaleHeight) * segment;
    ozoneColumn += Math.max(0, 1 - Math.abs(altitude - 25) / 15) * segment;
  }
  columns[0] = rayleighColumn;
  columns[1] = aerosolColumn;
  columns[2] = ozoneColumn;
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
