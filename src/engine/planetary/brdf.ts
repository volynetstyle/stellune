import { spectralDistribution } from '../observation/spectrum.ts';
import type {
  BRDFModel,
  RadianceMaterial,
  Reflectance,
  BRDFContext,
  SurfaceMaterial,
} from './types.ts';
import { clamp } from '../../shared/math.ts';
import { dot, normalize, add } from '../../shared/vector.ts';
import { fieldSpectrum, sampleField } from './fields.ts';

/** MODIS RossThick/LiSparse reciprocal kernels. Input cosines must be above the horizon. */
export function rossLiKernels(mu0: number, mu: number, cosPhi: number): readonly [number, number] {
  mu0 = clamp(mu0, 1e-6);
  mu = clamp(mu, 1e-6);
  cosPhi = clamp(cosPhi, -1, 1);
  const s0 = Math.sqrt(1 - mu0 * mu0),
    s = Math.sqrt(1 - mu * mu),
    cosPhase = clamp(mu0 * mu + s0 * s * cosPhi, -1, 1),
    phase = Math.acos(cosPhase);
  const ross = ((Math.PI / 2 - phase) * cosPhase + Math.sin(phase)) / (mu0 + mu) - Math.PI / 4;
  const tan0 = s0 / mu0,
    tan = s / mu,
    secSum = 1 / mu0 + 1 / mu;
  const d2 = Math.max(0, tan0 * tan0 + tan * tan - 2 * tan0 * tan * cosPhi),
    cosT = clamp((2 * Math.sqrt(d2 + (tan0 * tan) ** 2 * (1 - cosPhi * cosPhi))) / secSum),
    t = Math.acos(cosT);
  const overlap = ((t - Math.sin(t) * Math.cos(t)) * secSum) / Math.PI;
  return [ross, overlap - secSum + (1 + cosPhase) / (2 * mu0 * mu)];
}
export function fresnelDielectric(cosine: number, index: number): number {
  const c = clamp(Math.abs(cosine)),
    transmitted = Math.sqrt(Math.max(0, 1 - (1 - c * c) / index ** 2));
  const rs = (c - index * transmitted) / (c + index * transmitted),
    rp = (index * c - transmitted) / (index * c + transmitted);
  return (rs * rs + rp * rp) / 2;
}
export function brdfValue(
  model: BRDFModel,
  reflectance: Reflectance,
  ctx: BRDFContext,
  polarRatio = 1,
): readonly number[] {
  const n = ctx.intersection.normal,
    mu0 = clamp(dot(n, ctx.incoming), -1, 1),
    mu = clamp(dot(n, ctx.outgoing), -1, 1);
  if (mu0 <= 0 || mu <= 0) return Array<number>(12).fill(0);
  const cosPhase = clamp(dot(ctx.incoming, ctx.outgoing), -1, 1);
  if (model.kind === 'lambert') return reflectance.values.map((v) => v / Math.PI);
  if (model.kind === 'hapke') {
    const phase = Math.acos(cosPhase),
      g = model.asymmetry,
      phaseFunction = (1 - g * g) / (1 + 2 * g * cosPhase + g * g) ** 1.5;
    const opposition =
      model.oppositionAmplitude / (1 + Math.tan(phase / 2) / model.oppositionWidth);
    // Hapke isotropic H-function with a slope shadowing approximation; explicitly recorded in provenance.
    const roughness = Math.exp(
      (-(Math.tan(model.roughnessRadians) ** 2) *
        ((1 - mu0 * mu0) / mu0 ** 2 + (1 - mu * mu) / mu ** 2)) /
        2,
    );
    return reflectance.values.map((v) => {
      const w = clamp(
          (model.singleScatteringAlbedo * v) / Math.max(1e-12, model.referenceReflectance ?? 0.12),
        ),
        gamma = Math.sqrt(1 - w),
        h0 = (1 + 2 * mu0) / (1 + 2 * mu0 * gamma),
        h = (1 + 2 * mu) / (1 + 2 * mu * gamma);
      return (
        (w * ((1 + opposition) * phaseFunction + h0 * h - 1) * roughness) /
        (4 * Math.PI * (mu0 + mu))
      );
    });
  }
  if (model.kind === 'ross-li') {
    const sinProduct = Math.sqrt((1 - mu0 * mu0) * (1 - mu * mu)),
      cosPhi = sinProduct < 1e-12 ? 1 : (cosPhase - mu0 * mu) / sinProduct;
    const [vol, geo] = rossLiKernels(mu0, mu, cosPhi);
    return reflectance.values.map((_, i) => {
      const field = model.parameters;
      const parameters = field
        ? [0, 1, 2].map((c) =>
            sampleField(field, ctx.intersection.coordinates, i * 3 + c, polarRatio),
          )
        : [model.isotropic.values[i]!, model.volumetric.values[i]!, model.geometric.values[i]!];
      return Math.max(0, parameters[0]! + parameters[1]! * vol + parameters[2]! * geo) / Math.PI;
    });
  }
  const half = normalize(add(ctx.incoming, ctx.outgoing)),
    cosH = clamp(dot(n, half), 1e-6),
    variance = 0.003 + 0.00512 * model.windSpeedMetersPerSecond;
  const distribution =
    Math.exp(-(1 - cosH * cosH) / (cosH * cosH * variance)) / (Math.PI * variance * cosH ** 4);
  const masking = Math.min(
    1,
    Math.min(
      (2 * cosH * mu) / Math.max(1e-6, dot(ctx.outgoing, half)),
      (2 * cosH * mu0) / Math.max(1e-6, dot(ctx.outgoing, half)),
    ),
  );
  const specular =
    (fresnelDielectric(dot(ctx.incoming, half), model.refractiveIndex) * distribution * masking) /
    (4 * mu0 * mu);
  return model.diffuse.values.map((v) => v / Math.PI + specular);
}
export function createMaterial(material: SurfaceMaterial, polarRatio = 1): RadianceMaterial {
  const model =
    material.model.kind === 'hapke'
      ? {
          ...material.model,
          referenceReflectance: material.model.referenceReflectance ?? material.bands.values[6]!,
        }
      : material.model;
  return {
    evaluate(ctx) {
      const reflectance = material.field
        ? fieldSpectrum(material.field, ctx.intersection.coordinates, material.bands, polarRatio)
        : material.bands;
      let brdf = brdfValue(model, reflectance, ctx, polarRatio);
      if (material.ocean && material.oceanMask) {
        const ocean = brdfValue(material.ocean, reflectance, ctx),
          fraction = clamp(
            sampleField(material.oceanMask, ctx.intersection.coordinates, 0, polarRatio),
          );
        brdf = brdf.map((v, i) => (1 - fraction) * v + fraction * ocean[i]!);
      }
      const cosine = Math.max(0, dot(ctx.intersection.normal, ctx.incoming));
      return spectralDistribution(
        'W m^-2 sr^-1 nm^-1',
        brdf.map((v, i) => v * ctx.spectralIrradiance.values[i]! * cosine),
      );
    },
  };
}
