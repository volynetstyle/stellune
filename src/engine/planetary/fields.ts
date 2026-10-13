import { SPECTRAL_WAVELENGTHS_NM, spectralDistribution } from '../observation/spectrum.ts';
import type {
  DynamicCloudField,
  GeographicCoordinates,
  RasterField,
  Reflectance,
} from './types.ts';
import { clamp } from '../../shared/math.ts';

const FIELD_UNITS: Record<RasterField['semantic'], string> = {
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

export function validateField(field: RasterField): RasterField {
  const { width, height, channels, values, semantic } = field;
  if (
    !(semantic in FIELD_UNITS) ||
    field.mapping.projection !== 'equirectangular' ||
    !['planetocentric', 'planetographic'].includes(field.mapping.latitudeType) ||
    !['east', 'west'].includes(field.mapping.longitudeDirection) ||
    typeof field.mapping.northFirst !== 'boolean' ||
    (['height', 'optical-depth', 'mask'].includes(semantic) && channels !== 1)
  ) {
    throw new RangeError('Unsupported physical raster semantics or mapping.');
  }

  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    !Number.isInteger(channels) ||
    width < 2 ||
    height < 2 ||
    channels < 1 ||
    values.length !== width * height * channels
  ) {
    throw new RangeError('Invalid physical raster dimensions or samples.');
  }

  const min =
    semantic === 'height' || semantic === 'brdf-parameter'
      ? -Infinity
      : semantic === 'asymmetry'
        ? -1
        : 0;

  const max =
    semantic === 'reflectance' ||
    semantic === 'single-scattering-albedo' ||
    semantic === 'emissivity' ||
    semantic === 'mask' ||
    semantic === 'asymmetry'
      ? 1
      : Infinity;

  let invalidFinite = false;
  let invalidLower = false;
  let invalidUpper = false;

  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;

    if (!Number.isFinite(v)) {
      invalidFinite = true;
      continue;
    }

    if (v < min) invalidLower = true;
    if (v > max) invalidUpper = true;
  }

  if (invalidFinite) {
    throw new RangeError('Invalid physical raster dimensions or samples.');
  }

  if (
    field.unit !== FIELD_UNITS[semantic] ||
    (semantic === 'height' &&
      (!field.datum || !Number.isFinite(field.datum.radiusMeters) || field.datum.radiusMeters <= 0))
  ) {
    throw new RangeError(
      'A physical field requires compatible units and an explicit height datum.',
    );
  }

  if (invalidLower) {
    throw new RangeError('Invalid physical field range.');
  }

  if (invalidUpper) {
    throw new RangeError('Physical fraction exceeds one.');
  }

  const bands = field.wavelengthsNm;

  if (bands) {
    if (bands.length !== channels) {
      throw new RangeError('Spectral field band count mismatch.');
    }

    let previous = -Infinity;

    for (let i = 0; i < bands.length; i++) {
      const wavelength = bands[i]!;

      if (!Number.isFinite(wavelength) || wavelength <= previous) {
        throw new RangeError('Spectral field bands must increase strictly.');
      }

      previous = wavelength;
    }
  }

  if (
    !Number.isFinite(field.mapping.centralLongitudeDegrees) ||
    !field.provenance.source ||
    !field.provenance.url ||
    !field.provenance.license
  ) {
    throw new RangeError('A physical raster requires mapping and provenance.');
  }

  return field;
}

/** Bilinear sampling, periodic longitude and clamped poles, with explicit map conventions. */

const PI = Math.PI;
const TAU = 2 * PI;

export function sampleField(
  field: RasterField,
  coordinates: GeographicCoordinates,
  channel = 0,
  polarRatio = 1,
): number {
  const { width, height, channels, values, mapping } = field;
  const { longitude, latitude: phi } = coordinates;

  if (
    !Number.isInteger(channel) ||
    channel < 0 ||
    channel >= channels ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(phi) ||
    !Number.isFinite(polarRatio) ||
    polarRatio <= 0
  ) {
    throw new RangeError('Invalid field sample.');
  }

  // Latitude conversion.
  // For polarRatio === 1, the transform is identity
  // within the principal angular interval.
  const latitude =
    mapping.latitudeType === 'planetographic' && !(polarRatio === 1 && Math.abs(phi) <= PI)
      ? Math.atan2(Math.sin(phi), polarRatio * polarRatio * Math.cos(phi))
      : phi;

  // Longitude wraps periodically.
  const phase =
    (longitude * (mapping.longitudeDirection === 'east' ? 1 : -1)) / TAU +
    0.5 -
    mapping.centralLongitudeDegrees / 360;

  const u = phase - Math.floor(phase);

  // Horizontal sampling, including the periodic seam.
  const x = u * width - 0.5;
  const ix = Math.floor(x);
  const fx = x - ix;

  const x0 = ix < 0 ? width - 1 : ix;
  const nextX = x0 + 1;
  const x1 = nextX === width ? 0 : nextX;

  // Vertical sampling, clamped at the poles.
  const y = clamp(
    (0.5 + ((mapping.northFirst ? -1 : 1) * latitude) / PI) * height - 0.5,
    0,
    height - 1,
  );

  const y0 = Math.floor(y);
  const y1 = y0 + 1 < height ? y0 + 1 : y0;
  const fy = y - y0;

  // Compute four array offsets.
  const row0 = y0 * width * channels + channel;
  const row1 = y1 * width * channels + channel;
  const col0 = x0 * channels;
  const col1 = x1 * channels;

  const a = values[row0 + col0]!;
  const b = values[row0 + col1]!;
  const c = values[row1 + col0]!;
  const d = values[row1 + col1]!;

  // Bilinear interpolation.
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;

  return top + (bottom - top) * fy;
}

interface FieldFootprint {
  readonly i00: number;
  readonly i10: number;
  readonly i01: number;
  readonly i11: number;
  readonly fx: number;
  readonly fy: number;
}

function fieldFootprint(
  field: RasterField,
  coordinates: GeographicCoordinates,
  polarRatio: number,
): FieldFootprint {
  const { width, height, channels, mapping } = field;
  const { longitude, latitude: phi } = coordinates;

  if (
    !Number.isFinite(longitude) ||
    !Number.isFinite(phi) ||
    !Number.isFinite(polarRatio) ||
    polarRatio <= 0
  ) {
    throw new RangeError('Invalid geographic coordinates or polar ratio.');
  }

  const latitude =
    mapping.latitudeType === 'planetographic' && !(polarRatio === 1 && Math.abs(phi) <= PI)
      ? Math.atan2(Math.sin(phi), polarRatio * polarRatio * Math.cos(phi))
      : phi;

  const phase =
    (longitude * (mapping.longitudeDirection === 'east' ? 1 : -1)) / TAU +
    0.5 -
    mapping.centralLongitudeDegrees / 360;

  const u = phase - Math.floor(phase);

  const x = u * width - 0.5;
  const ix = Math.floor(x);
  const fx = x - ix;

  const x0 = ix < 0 ? width - 1 : ix;
  const x1 = x0 + 1 === width ? 0 : x0 + 1;

  const y = clamp(
    (0.5 + ((mapping.northFirst ? -1 : 1) * latitude) / PI) * height - 0.5,
    0,
    height - 1,
  );

  const y0 = Math.floor(y);
  const y1 = Math.min(y0 + 1, height - 1);
  const fy = y - y0;

  const row0 = y0 * width * channels;
  const row1 = y1 * width * channels;

  return {
    i00: row0 + x0 * channels,
    i10: row0 + x1 * channels,
    i01: row1 + x0 * channels,
    i11: row1 + x1 * channels,
    fx,
    fy,
  };
}

function sampleChannel(values: RasterField['values'], p: FieldFootprint, channel: number): number {
  const a = values[p.i00 + channel]!;
  const b = values[p.i10 + channel]!;
  const c = values[p.i01 + channel]!;
  const d = values[p.i11 + channel]!;

  const top = a + (b - a) * p.fx;
  const bottom = c + (d - c) * p.fx;

  return top + (bottom - top) * p.fy;
}

export function fieldSpectrum(
  field: RasterField,
  coordinates: GeographicCoordinates,
  fallback: Reflectance,
  polarRatio = 1,
): Reflectance {
  if (field.semantic !== 'reflectance') {
    throw new RangeError('Only reflectance fields can drive surface reflectance.');
  }

  const bands = field.wavelengthsNm;

  // Single-channel broadband reflectance.
  if (!bands) {
    if (field.channels !== 1) {
      throw new RangeError('Multiband reflectance requires wavelengths.');
    }

    const value = sampleField(field, coordinates, 0, polarRatio);

    return spectralDistribution(
      '1',
      fallback.values.map(() => value),
    );
  }

  const footprint = fieldFootprint(field, coordinates, polarRatio);

  const output = new Array<number>(SPECTRAL_WAVELENGTHS_NM.length);

  // Two-entry band cache.
  let cachedA = -1;
  let cachedB = -1;
  let valueA = 0;
  let valueB = 0;

  const readBand = (channel: number): number => {
    if (channel === cachedA) return valueA;
    if (channel === cachedB) return valueB;

    cachedA = cachedB;
    valueA = valueB;

    cachedB = channel;
    valueB = sampleChannel(field.values, footprint, channel);

    return valueB;
  };

  const last = bands.length - 1;
  const minimum = bands[0]!;
  const maximum = bands[last]!;

  for (let i = 0; i < output.length; i++) {
    const wavelength = SPECTRAL_WAVELENGTHS_NM[i]!;

    if (wavelength < minimum || wavelength > maximum) {
      output[i] = fallback.values[i]!;
      continue;
    }

    // First spectral band >= wavelength.
    let lo = 0;
    let hi = last;

    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);

      if (bands[mid]! < wavelength) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    if (lo === 0) {
      output[i] = readBand(0);
      continue;
    }

    const lower = lo - 1;

    const t = (wavelength - bands[lower]!) / (bands[lo]! - bands[lower]!);

    const a = readBand(lower);
    const b = readBand(lo);

    output[i] = (1 - t) * a + t * b;
  }

  return spectralDistribution('1', output);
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

  let left = 0;
  let right = epochs.length;

  while (left < right) {
    const mid = Math.floor((left + right) / 2);

    if (epochs[mid]!.epoch.julianDay < julianDay) {
      left = mid + 1;
    } else {
      right = mid;
    }
  }

  const upper = left;

  if (upper === 0) return sample(0);
  if (upper === epochs.length) return sample(epochs.length - 1);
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
