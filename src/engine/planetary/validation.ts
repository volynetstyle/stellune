import type { PlanetAsset, Reflectance, RingMedium } from './types.ts';
import { validateField } from './fields.ts';
import { spectralDistribution } from '../observation/spectrum.ts';

export function isValidRingProfile(profile: RingMedium['profile']) {
  return profile.every(
    (v, i, a) =>
      Number.isFinite(v.radiusMeters) &&
      Number.isFinite(v.normalOpticalDepth) &&
      v.normalOpticalDepth >= 0 &&
      (i === 0 || v.radiusMeters > a[i - 1]!.radiusMeters),
  );
}

export function validateFraction(spectrum: Reflectance, upper = 1): void {
  spectralDistribution('1', spectrum.values);
  if (spectrum.unit !== '1' || spectrum.values.some((v) => v > upper))
    throw new RangeError('Invalid dimensionless physical fraction.');
}
/** Applied at the asset boundary, including imported JSON; static types alone cannot enforce physical invariants. */
export function validatePlanet(asset: PlanetAsset): PlanetAsset {
  if (
    !asset.id ||
    (asset.kind !== 'surface' && asset.kind !== 'volume') ||
    asset.shape.referenceEllipsoid.radiiMeters.some((v) => !Number.isFinite(v) || v <= 0)
  )
    throw new RangeError('Invalid planetary identity or ellipsoid.');
  if (asset.kind === 'volume' && ('reflectance' in asset || !asset.atmosphere))
    throw new RangeError('A gas volume cannot have a surface material.');
  if (asset.shape.height) validateField(asset.shape.height);
  if (asset.kind === 'surface') {
    validateFraction(asset.reflectance.bands);
    if (asset.reflectance.field) {
      validateField(asset.reflectance.field);
      if (asset.reflectance.field.semantic !== 'reflectance')
        throw new RangeError(
          'A surface requires reflectance, not observed radiance or radar imagery.',
        );
    }
    const model = asset.reflectance.model;
    if (
      model.kind === 'hapke' &&
      (![
        model.singleScatteringAlbedo,
        model.asymmetry,
        model.oppositionAmplitude,
        model.oppositionWidth,
        model.roughnessRadians,
      ].every(Number.isFinite) ||
        model.singleScatteringAlbedo < 0 ||
        model.singleScatteringAlbedo > 1 ||
        Math.abs(model.asymmetry) >= 1 ||
        model.oppositionAmplitude < 0 ||
        model.oppositionWidth <= 0 ||
        model.roughnessRadians < 0 ||
        model.roughnessRadians >= Math.PI / 2)
    )
      throw new RangeError('Invalid Hapke material parameters.');
    if (model.kind === 'ross-li') {
      validateFraction(model.isotropic);
      validateFraction(model.volumetric, Infinity);
      validateFraction(model.geometric, Infinity);
      if (model.parameters) {
        validateField(model.parameters);
        if (model.parameters.channels !== 36 || model.parameters.semantic !== 'brdf-parameter')
          throw new RangeError('Ross/Li fields require 12 bands × 3 ordered coefficients.');
      }
    }
    const ocean = model.kind === 'ocean' ? model : asset.reflectance.ocean;
    if (
      ocean &&
      (!(ocean.refractiveIndex > 1) ||
        !Number.isFinite(ocean.windSpeedMetersPerSecond) ||
        ocean.windSpeedMetersPerSecond < 0)
    )
      throw new RangeError('Invalid ocean refractive index/wind.');
    if (ocean) validateFraction(ocean.diffuse);
    if (asset.reflectance.oceanMask) {
      validateField(asset.reflectance.oceanMask);
      if (asset.reflectance.oceanMask.semantic !== 'mask')
        throw new RangeError('Ocean coverage requires a physical mask.');
    }
  }
  if (asset.atmosphere) {
    if (
      !Number.isInteger(asset.atmosphere.scatteringOrders) ||
      asset.atmosphere.scatteringOrders < 0 ||
      asset.atmosphere.scatteringOrders > 256
    )
      throw new RangeError('Invalid atmospheric scattering order limit.');
    for (const layer of asset.atmosphere.layers) {
      validateFraction(layer.opticalDepth, Infinity);
      validateFraction(layer.singleScatteringAlbedo);
      if (
        ![
          layer.baseAltitudeMeters,
          layer.topAltitudeMeters,
          layer.scaleHeightMeters,
          layer.asymmetry,
        ].every(Number.isFinite) ||
        layer.baseAltitudeMeters < 0 ||
        layer.topAltitudeMeters <= layer.baseAltitudeMeters ||
        layer.scaleHeightMeters <= 0 ||
        Math.abs(layer.asymmetry) >= 1
      )
        throw new RangeError('Invalid atmospheric layer.');
    }
  }
  if (asset.rings) {
    validateFraction(asset.rings.singleScatteringAlbedo);
    if (!asset.rings.profile.length || !isValidRingProfile(asset.rings.profile))
      throw new RangeError('Invalid ring normal optical depth profile.');
  }
  return asset;
}
