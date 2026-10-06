import type { Vec3 } from '../../units.ts';
import type { DirectionalRadiantSource } from '../../sources.ts';
import { SPECTRAL_WAVELENGTHS_NM } from '../../spectrum.ts';
import type { CompiledOpticalAtmosphere } from '../optical.ts';
import { opticalDensities } from '../optical.ts';
import { PLANET_RADIUS_KM as R } from '../state.ts';
import {
  distanceToAtmosphereTopKm,
  integrateDensityColumns,
  rayIntersectsGround,
} from '../transmittance.ts';

const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
const normalized = (v: Vec3): Vec3 => {
  const length = Math.hypot(v.x, v.y, v.z);
  if (!Number.isFinite(length) || length === 0)
    throw new RangeError('Reference directions must be nonzero.');
  return { x: v.x / length, y: v.y / length, z: v.z / length };
};

export function rayleighPhase(cosine: number): number {
  return (3 * (1 + cosine * cosine)) / (16 * Math.PI);
}
export function aerosolPhase(cosine: number, g: number): number {
  return (1 - g * g) / (4 * Math.PI * (1 + g * g - 2 * g * cosine) ** 1.5);
}

/** Independent finite-disc Earth clipping, including the visible segment centroid. */
function visibleDisc(point: Vec3, source: DirectionalRadiantSource) {
  const radius = Math.hypot(point.x, point.y, point.z);
  const up = normalized(point),
    direction = normalized(source.direction);
  const altitude = Math.asin(Math.max(-1, Math.min(1, dot(up, direction))));
  const x = (altitude + Math.acos(R / radius)) / Math.max(1e-6, source.angularRadius);
  if (x <= -1) return { fraction: 0, direction };
  if (x >= 1) return { fraction: 1, direction };
  const segment = Math.sqrt(1 - x * x);
  const fraction = 0.5 + (Math.asin(x) + x * segment) / Math.PI;
  const center = (2 * segment ** 3) / (3 * Math.PI * fraction);
  const apparent = altitude + source.angularRadius * center;
  const parallel = dot(up, direction);
  const horizontal = normalized({
    x: direction.x - up.x * parallel,
    y: direction.y - up.y * parallel,
    z: direction.z - up.z * parallel,
  });
  return {
    fraction,
    direction: {
      x: horizontal.x * Math.cos(apparent) + up.x * Math.sin(apparent),
      y: horizontal.y * Math.cos(apparent) + up.y * Math.sin(apparent),
      z: horizontal.z * Math.cos(apparent) + up.z * Math.sin(apparent),
    },
  };
}

function interpolate(values: readonly number[], wavelength: number): number {
  const index = Math.max(
    0,
    Math.min(10, SPECTRAL_WAVELENGTHS_NM.findIndex((w) => w >= wavelength) - 1),
  );
  const fraction =
    (wavelength - SPECTRAL_WAVELENGTHS_NM[index]!) /
    (SPECTRAL_WAVELENGTHS_NM[index + 1]! - SPECTRAL_WAVELENGTHS_NM[index]!);
  return values[index]! * (1 - fraction) + values[index + 1]! * fraction;
}

/**
 * Float64 direct single-scattering oracle; no GPU LUTs, display or empirical sky.
 * Wavelengths may be the 12-channel runtime grid or a dense 1-nm reference grid.
 * Multiple scattering and night emission are validated separately from this oracle.
 */
export function referenceSingleScattering(
  atmosphere: CompiledOpticalAtmosphere,
  sources: readonly DirectionalRadiantSource[],
  viewing: Vec3,
  options: { wavelengthsNm?: readonly number[]; viewSteps?: number; lightSteps?: number } = {},
) {
  const wavelengthsNm = options.wavelengthsNm ?? SPECTRAL_WAVELENGTHS_NM;
  const steps = options.viewSteps ?? 512;
  const lightSteps = options.lightSteps ?? 2048;
  if (!Number.isInteger(steps) || steps <= 0 || !Number.isInteger(lightSteps) || lightSteps <= 0)
    throw new RangeError('Reference integration steps must be positive integers.');
  const view = normalized(viewing);
  const r = R + atmosphere.state.observerAltitudeKm;
  let length = distanceToAtmosphereTopKm(r, view.y);
  if (rayIntersectsGround(r, view.y))
    length = -r * view.y - Math.sqrt(r * r * view.y * view.y - (r - R) * (r + R));
  const beta = wavelengthsNm.map(atmosphere.coefficients);
  const radiance = wavelengthsNm.map(() => 0),
    throughput = wavelengthsNm.map(() => 1);
  const irradiances = sources.map((source) =>
    wavelengthsNm.map(
      (wavelength) =>
        interpolate(source.spectralIrradiance.values, wavelength) * source.occultation,
    ),
  );
  for (let step = 0; step < steps; step++) {
    const a = length * (step / steps) ** 2,
      b = length * ((step + 1) / steps) ** 2;
    const s = (a + b) / 2,
      ds = b - a;
    const point = { x: view.x * s, y: r + view.y * s, z: view.z * s };
    const radius = Math.hypot(point.x, point.y, point.z);
    const density = opticalDensities(atmosphere, Math.max(0, Math.min(100, radius - R)));
    const incoming = wavelengthsNm.map(() => 0);
    sources.forEach((source, sourceIndex) => {
      const disc = visibleDisc(point, source);
      if (disc.fraction === 0 || source.occultation === 0) return;
      const cosine = dot(normalized(source.direction), view);
      const mu = dot(normalized(point), disc.direction);
      if (rayIntersectsGround(radius, mu)) return;
      const columns = integrateDensityColumns(atmosphere, radius, mu, lightSteps);
      beta.forEach((coefficient, i) => {
        const tau =
          columns[0] * coefficient.rayleighKmInverse +
          columns[1] * coefficient.aerosolKmInverse +
          columns[2] * coefficient.ozoneKmInverse;
        const phaseScattering =
          coefficient.rayleighKmInverse * density.rayleigh * rayleighPhase(cosine) +
          coefficient.aerosolKmInverse *
            density.aerosol *
            coefficient.singleScatteringAlbedo *
            aerosolPhase(cosine, coefficient.asymmetry);
        incoming[i]! +=
          irradiances[sourceIndex]![i]! * Math.exp(-tau) * disc.fraction * phaseScattering;
      });
    });
    beta.forEach((coefficient, i) => {
      const extinction =
        coefficient.rayleighKmInverse * density.rayleigh +
        coefficient.aerosolKmInverse * density.aerosol +
        coefficient.ozoneKmInverse * density.ozone;
      const integral = extinction === 0 ? ds : -Math.expm1(-extinction * ds) / extinction;
      radiance[i]! += throughput[i]! * integral * incoming[i]!;
      throughput[i]! *= Math.exp(-extinction * ds);
    });
  }
  return { wavelengthsNm: [...wavelengthsNm], radiance, unit: 'W m^-2 sr^-1 nm^-1' as const };
}
