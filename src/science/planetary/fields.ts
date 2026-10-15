import { SPECTRAL_WAVELENGTHS_NM, spectralDistribution } from '../radiometry/spectrum.ts';
import type {
  DynamicCloudField,
  GeographicCoordinates,
  RasterField,
  Reflectance,
} from './types.ts';
import { clamp } from '../../core/math/math.ts';

export function validateField(field: RasterField): RasterField {
  if (
    !Number.isInteger(field.width) ||
    !Number.isInteger(field.height) ||
    !Number.isInteger(field.channels) ||
    field.width < 2 ||
    field.height < 2 ||
    field.channels < 1 ||
    field.values.length !== field.width * field.height * field.channels ||
    !field.values.every(Number.isFinite)
  )
    throw new RangeError('Invalid physical raster dimensions or samples.');
  const units = {
    height: 'm',
    reflectance: '1',
    'radiance-factor': '1',
    radiance: 'W m^-2 sr^-1 nm^-1',
    'brdf-parameter': '1',
    roughness: 'rad',
    'optical-depth': '1',
    'single-scattering-albedo': '1',
    asymmetry: '1',
    emissivity: '1',
    mask: '1',
  };
  if (
    field.unit !== units[field.semantic] ||
    (field.semantic === 'height' && (!field.datum || !(field.datum.radiusMeters > 0)))
  )
    throw new RangeError(
      'A physical field requires compatible units and an explicit height datum.',
    );
  if (
    field.semantic !== 'height' &&
    field.semantic !== 'brdf-parameter' &&
    field.values.some((v) => v < (field.semantic === 'asymmetry' ? -1 : 0))
  )
    throw new RangeError('Invalid physical field range.');
  if (
    ['reflectance', 'single-scattering-albedo', 'emissivity', 'mask', 'asymmetry'].includes(
      field.semantic,
    ) &&
    field.values.some((v) => v > 1)
  )
    throw new RangeError('Physical fraction exceeds one.');
  if (
    field.wavelengthsNm &&
    (field.wavelengthsNm.length !== field.channels ||
      field.wavelengthsNm.some((v, i, a) => !Number.isFinite(v) || (i > 0 && v <= a[i - 1]!)))
  )
    throw new RangeError('Spectral field bands must increase strictly.');
  if (
    !Number.isFinite(field.mapping.centralLongitudeDegrees) ||
    !field.provenance.source ||
    !field.provenance.url ||
    !field.provenance.license
  )
    throw new RangeError('A physical raster requires mapping and provenance.');
  return field;
}
/** Bilinear sampling, periodic longitude and clamped poles, with explicit map conventions. */
export function sampleField(
  field: RasterField,
  coordinates: GeographicCoordinates,
  channel = 0,
  polarRatio = 1,
): number {
  if (
    channel < 0 ||
    channel >= field.channels ||
    !Number.isInteger(channel) ||
    !Number.isFinite(coordinates.longitude) ||
    !Number.isFinite(coordinates.latitude)
  )
    throw new RangeError('Invalid field sample.');
  const latitude =
    field.mapping.latitudeType === 'planetographic'
      ? Math.atan2(Math.sin(coordinates.latitude), polarRatio ** 2 * Math.cos(coordinates.latitude))
      : coordinates.latitude;
  const longitude = coordinates.longitude * (field.mapping.longitudeDirection === 'east' ? 1 : -1);
  const u =
    (((longitude / (2 * Math.PI) + 0.5 - field.mapping.centralLongitudeDegrees / 360) % 1) + 1) % 1;
  const v = clamp(0.5 + ((field.mapping.northFirst ? -1 : 1) * latitude) / Math.PI);
  const x = u * field.width - 0.5,
    y = clamp(v * field.height - 0.5, 0, field.height - 1),
    ix = Math.floor(x),
    iy = Math.floor(y),
    fx = x - ix,
    fy = y - iy;
  const at = (px: number, py: number) =>
    field.values[
      (py * field.width + (((px % field.width) + field.width) % field.width)) * field.channels +
        channel
    ]!;
  return (
    (1 - fy) * ((1 - fx) * at(ix, iy) + fx * at(ix + 1, iy)) +
    fy *
      ((1 - fx) * at(ix, Math.min(iy + 1, field.height - 1)) +
        fx * at(ix + 1, Math.min(iy + 1, field.height - 1)))
  );
}
export function fieldSpectrum(
  field: RasterField,
  coordinates: GeographicCoordinates,
  fallback: Reflectance,
  polarRatio = 1,
): Reflectance {
  if (field.semantic !== 'reflectance')
    throw new RangeError('Only reflectance fields can drive surface reflectance.');
  const bands = field.wavelengthsNm;
  if (!bands) {
    if (field.channels !== 1) throw new RangeError('Multiband reflectance requires wavelengths.');
    return spectralDistribution(
      '1',
      fallback.values.map(() => sampleField(field, coordinates, 0, polarRatio)),
    );
  }
  return spectralDistribution(
    '1',
    SPECTRAL_WAVELENGTHS_NM.map((wavelength) => {
      const upper = bands.findIndex((v) => v >= wavelength);
      if (wavelength < bands[0]! || wavelength > bands[bands.length - 1]!)
        return fallback.values[SPECTRAL_WAVELENGTHS_NM.indexOf(wavelength)]!;
      if (upper === 0) return sampleField(field, coordinates, 0, polarRatio);
      const t = (wavelength - bands[upper - 1]!) / (bands[upper]! - bands[upper - 1]!);
      return (
        (1 - t) * sampleField(field, coordinates, upper - 1, polarRatio) +
        t * sampleField(field, coordinates, upper, polarRatio)
      );
    }),
  );
}
export function cloudOpticalDepth(
  state: DynamicCloudField,
  julianDay: number,
  coordinates: GeographicCoordinates,
): number {
  const epochs = state.epochs;
  if (!epochs.length) return 1;
  const sample = (index: number) => {
    const e = epochs[index]!;
    return sampleField(e.opticalDepth, {
      ...coordinates,
      longitude:
        coordinates.longitude -
        state.angularVelocityRadiansPerSecond * (julianDay - e.epoch.julianDay) * 86400,
    });
  };
  const upper = epochs.findIndex((e) => e.epoch.julianDay >= julianDay);
  if (upper === 0) return sample(0);
  if (upper < 0) return sample(epochs.length - 1);
  const t =
    (julianDay - epochs[upper - 1]!.epoch.julianDay) /
    (epochs[upper]!.epoch.julianDay - epochs[upper - 1]!.epoch.julianDay);
  return state.interpolation === 'nearest'
    ? sample(t <= 0.5 ? upper - 1 : upper)
    : (1 - t) * sample(upper - 1) + t * sample(upper);
}
/** Viking contributes spectral ratios; TES controls solar-weighted reflected energy. */
export function normalizeChroma(
  albedo: number,
  chroma: readonly number[],
  solarWeights: readonly number[],
): Reflectance {
  if (
    !(albedo >= 0 && albedo <= 1) ||
    chroma.length !== 12 ||
    solarWeights.length !== 12 ||
    chroma.some((v) => !Number.isFinite(v) || v < 0) ||
    solarWeights.some((v) => !Number.isFinite(v) || v < 0)
  )
    throw new RangeError('Invalid albedo/chroma normalization.');
  const weight = solarWeights.reduce((a, b) => a + b, 0),
    mean = chroma.reduce((s, v, i) => s + v * solarWeights[i]!, 0) / weight;
  if (!(mean > 0)) throw new RangeError('Chroma requires a positive weighted mean.');
  const values = chroma.map((v) => (albedo * v) / mean);
  if (values.some((v) => v > 1))
    throw new RangeError('Normalized chroma exceeds physical reflectance.');
  return spectralDistribution('1', values);
}
