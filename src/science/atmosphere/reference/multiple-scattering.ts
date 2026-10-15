import type { CompiledOpticalAtmosphere } from '../models/optical.ts';
import { opticalDensities } from '../models/optical.ts';
import { PLANET_RADIUS_KM as R } from '../models/state.ts';
import {
  distanceToAtmosphereTopKm,
  spectralTransmittance,
  rayIntersectsGround,
} from '../transport/transmittance.ts';
import { SPECTRAL_WAVELENGTHS_NM, spectralDistribution } from '../../radiometry/spectrum.ts';
import { referenceSingleScattering } from './spectral-rte.ts';

/**
 * Float64 angular integration of the isotropic higher-order closure J=L2/(1-f).
 * This validates the realtime approximation's implementation, not the error of
 * isotropizing all higher orders against a full-order RTE solver.
 */
export function referenceMultipleScattering(
  atmosphere: CompiledOpticalAtmosphere,
  altitudeKm: number,
  solarCosine: number,
  options: { viewSteps?: number; lightSteps?: number } = {},
) {
  const viewSteps = options.viewSteps ?? 256,
    lightSteps = options.lightSteps ?? 2048;
  if (
    !Number.isFinite(altitudeKm) ||
    altitudeKm < 0 ||
    altitudeKm > 100 ||
    !Number.isFinite(solarCosine) ||
    Math.abs(solarCosine) > 1 ||
    !Number.isInteger(viewSteps) ||
    viewSteps <= 0
  )
    throw new RangeError('Invalid multiple-scattering reference coordinates.');
  const height = Math.max(0.002, altitudeKm),
    r = R + height;
  const local = { ...atmosphere, state: { ...atmosphere.state, observerAltitudeKm: height } };
  const source = {
    direction: { x: Math.sqrt(1 - solarCosine ** 2), y: solarCosine, z: 0 },
    angularRadius: 1e-6,
    spectralIrradiance: spectralDistribution('W m^-2 nm^-1', Array<number>(12).fill(1)),
    occultation: 1,
  };
  const beta = SPECTRAL_WAVELENGTHS_NM.map(atmosphere.coefficients);
  const meanLight = Array<number>(12).fill(0),
    meanReturn = Array<number>(12).fill(0);
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 8; x++) {
      const mu = -1 + (2 * (y + 0.5)) / 4,
        azimuth = (2 * Math.PI * (x + 0.5)) / 8;
      const view = {
        x: Math.sqrt(1 - mu * mu) * Math.cos(azimuth),
        y: mu,
        z: Math.sqrt(1 - mu * mu) * Math.sin(azimuth),
      };
      const light = referenceSingleScattering(local, [source], view, {
        viewSteps,
        lightSteps,
      }).radiance;
      const ground = rayIntersectsGround(r, mu);
      const length = ground
        ? -r * mu - Math.sqrt(r * r * mu * mu - (r - R) * (r + R))
        : distanceToAtmosphereTopKm(r, mu);
      const throughput = Array<number>(12).fill(1),
        returned = Array<number>(12).fill(0);
      for (let i = 0; i < viewSteps; i++) {
        const a = length * (i / viewSteps) ** 2,
          b = length * ((i + 1) / viewSteps) ** 2,
          s = (a + b) / 2;
        const radius = Math.sqrt(r * r + s * s + 2 * r * mu * s);
        const density = opticalDensities(local, Math.max(0, Math.min(100, radius - R)));
        beta.forEach((coefficient, channel) => {
          const br = coefficient.rayleighKmInverse * density.rayleigh,
            ba = coefficient.aerosolKmInverse * density.aerosol;
          const extinction = br + ba + coefficient.ozoneKmInverse * density.ozone;
          const scattering = br + ba * coefficient.singleScatteringAlbedo;
          const integral =
            extinction === 0 ? b - a : -Math.expm1(-extinction * (b - a)) / extinction;
          returned[channel]! += throughput[channel]! * integral * scattering;
          throughput[channel]! *= Math.exp(-extinction * (b - a));
        });
      }
      if (ground) {
        const groundPoint = { x: view.x * length, y: r + view.y * length, z: view.z * length };
        const cosine =
          (groundPoint.x * source.direction.x + groundPoint.y * source.direction.y) / R;
        const groundTransmission = spectralTransmittance(
          local,
          R,
          Math.max(-1, Math.min(1, cosine)),
          lightSteps,
        );
        beta.forEach((_, channel) => {
          const albedo = local.state.groundAlbedo.values[channel]!;
          light[channel]! +=
            (throughput[channel]! *
              albedo *
              Math.max(0, cosine) *
              groundTransmission.values[channel]!) /
            Math.PI;
          returned[channel]! += throughput[channel]! * albedo;
        });
      }
      light.forEach((value, i) => {
        meanLight[i]! += value / 32;
        meanReturn[i]! += returned[i]! / 32;
      });
    }
  return {
    values: meanLight.map((value, i) => value / Math.max(0.001, 1 - meanReturn[i]!)),
    meanReturn,
    unit: 'sr^-1' as const,
  };
}
