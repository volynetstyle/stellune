import type { PlanetAsset, RasterField, DynamicCloudField } from './types.ts';
import { validateField } from './fields.ts';
import { fraction } from './catalog.ts';

export function validateCloudState(state: DynamicCloudField): DynamicCloudField {
  if (
    !Number.isFinite(state.angularVelocityRadiansPerSecond) ||
    state.epochs.some(
      (v, i, a) =>
        !Number.isFinite(v.epoch.julianDay) ||
        v.epoch.scale !== 'TDB' ||
        v.opticalDepth.semantic !== 'optical-depth' ||
        (i > 0 && v.epoch.julianDay <= a[i - 1]!.epoch.julianDay),
    )
  )
    throw new RangeError('Cloud state requires strictly ordered TDB optical-depth epochs.');
  for (const epoch of state.epochs) validateField(epoch.opticalDepth);
  return state;
}

/** Observed radiance can constrain a cloud retrieval, but cannot be relabelled reflectance. */
export function retrieveCloudDepth(
  radianceFactor: RasterField,
  singleScatteringAlbedo: number,
  solarCosine: number,
  viewCosine: number,
  phase: number,
): RasterField {
  validateField(radianceFactor);
  if (
    radianceFactor.semantic !== 'radiance-factor' ||
    !(
      singleScatteringAlbedo > 0 &&
      singleScatteringAlbedo <= 1 &&
      solarCosine > 0 &&
      viewCosine > 0 &&
      phase > 0
    )
  )
    throw new RangeError(
      'Cloud retrieval requires radiance factor and original viewing/illumination geometry.',
    );
  const maximum = (Math.PI * singleScatteringAlbedo * phase) / (1 + viewCosine / solarCosine);
  return validateField({
    ...radianceFactor,
    semantic: 'optical-depth',
    unit: '1',
    values: radianceFactor.values.map((v) => {
      if (v >= maximum)
        throw new RangeError(
          'Observation is outside single-scattering retrieval range; use a multiple-scattering retrieval.',
        );
      return -Math.log1p(-v / maximum) / (1 / viewCosine + 1 / solarCosine);
    }),
    provenance: {
      ...radianceFactor.provenance,
      quality: 'derived',
      assumptions: [
        ...radianceFactor.provenance.assumptions,
        'Single-scattering slab inversion using recorded incidence, emission, phase and SSA.',
      ],
    },
  });
}

export function attachField(asset: PlanetAsset, field: RasterField): PlanetAsset {
  validateField(field);
  const provenance = [...asset.provenance, field.provenance];
  if (field.semantic === 'height')
    return { ...asset, shape: { ...asset.shape, height: field }, provenance };
  if (field.semantic === 'reflectance' && asset.kind === 'surface')
    return { ...asset, reflectance: { ...asset.reflectance, field }, provenance };
  if (
    field.semantic === 'brdf-parameter' &&
    asset.kind === 'surface' &&
    asset.reflectance.model.kind === 'ross-li' &&
    field.channels === 36
  )
    return {
      ...asset,
      reflectance: {
        ...asset.reflectance,
        model: { ...asset.reflectance.model, parameters: field },
      },
      provenance,
    };
  if (field.semantic === 'mask' && asset.kind === 'surface')
    return { ...asset, reflectance: { ...asset.reflectance, oceanMask: field }, provenance };
  if (field.semantic === 'optical-depth' && asset.atmosphere) {
    const state: DynamicCloudField = {
      epochs: [{ epoch: { scale: 'TDB', julianDay: 2451545 }, opticalDepth: field }],
      interpolation: 'nearest',
      angularVelocityRadiansPerSecond: 0,
      provenance: field.provenance,
    };
    const layers = [...asset.atmosphere.layers],
      index = layers.length - 1,
      base = layers[index];
    if (!base) throw new RangeError('A cloud field requires an atmospheric layer.');
    layers[index] = { ...base, opticalDepth: fraction(1), state };
    return { ...asset, clouds: state, atmosphere: { ...asset.atmosphere, layers }, provenance };
  }
  throw new RangeError(`Field ${field.semantic} is incompatible with ${asset.kind} asset.`);
}
