import type {
  PlanetAsset,
  RasterField,
  RingMedium,
  DataProvenance,
  DynamicCloudField,
} from './types.ts';
import { validateField } from './fields.ts';
import { fraction } from './catalog.ts';

export interface NumericRaster {
  readonly width: number;
  readonly height: number;
  readonly channels: number;
  readonly values: readonly number[];
}
/** FITS primary/IMAGE HDUs, integer and IEEE samples, BSCALE/BZERO and BLANK. No colour inference. */
export function decodeFits(buffer: ArrayBuffer, hdu = 0): NumericRaster {
  const view = new DataView(buffer),
    decoder = new TextDecoder('ascii');
  let offset = 0;
  for (let index = 0; offset < buffer.byteLength; index++) {
    const header = new Map<string, string>();
    let cursor = offset,
      ended = false;
    while (cursor + 80 <= buffer.byteLength) {
      const card = decoder.decode(new Uint8Array(buffer, cursor, 80));
      cursor += 80;
      if (card.slice(0, 8).trim() === 'END') {
        ended = true;
        break;
      }
      if (card[8] === '=')
        header.set(card.slice(0, 8).trim(), card.slice(10).split('/')[0]!.trim());
    }
    if (!ended) throw new RangeError('Truncated FITS header.');
    const data = offset + Math.ceil((cursor - offset) / 2880) * 2880,
      bitpix = Number(header.get('BITPIX')),
      axes = Number(header.get('NAXIS')),
      width = Number(header.get('NAXIS1') ?? 0),
      height = Number(header.get('NAXIS2') ?? 1),
      channels = Number(header.get('NAXIS3') ?? 1),
      count = width * height * channels;
    if (
      ![8, 16, 32, 64, -32, -64].includes(bitpix) ||
      !Number.isInteger(axes) ||
      axes < 0 ||
      axes > 3 ||
      !Number.isSafeInteger(count)
    )
      throw new RangeError('Unsupported FITS image structure.');
    const bytes = Math.abs(bitpix) / 8;
    if (data + count * bytes > buffer.byteLength) throw new RangeError('Truncated FITS data.');
    if (index === hdu) {
      if (axes < 2) throw new RangeError('FITS field requires a 2D or 3D image HDU.');
      const scale = Number(header.get('BSCALE') ?? 1),
        zero = Number(header.get('BZERO') ?? 0),
        blank = header.has('BLANK') ? Number(header.get('BLANK')) : undefined,
        values = Array<number>(count);
      for (let c = 0; c < channels; c++)
        for (let p = 0; p < width * height; p++) {
          const at = data + (c * width * height + p) * bytes,
            v =
              bitpix === 8
                ? view.getUint8(at)
                : bitpix === 16
                  ? view.getInt16(at)
                  : bitpix === 32
                    ? view.getInt32(at)
                    : bitpix === 64
                      ? Number(view.getBigInt64(at))
                      : bitpix === -32
                        ? view.getFloat32(at)
                        : view.getFloat64(at);
          if (v === blank || !Number.isFinite(v))
            throw new RangeError(
              'FITS missing samples require an explicit mask/inpainting preprocessing step.',
            );
          values[p * channels + c] = v * scale + zero;
        }
      return { width, height, channels, values };
    }
    offset = data + Math.ceil((count * bytes) / 2880) * 2880;
  }
  throw new RangeError('FITS HDU was not found.');
}
/** Baseline uncompressed numeric TIFF strips, used by NASA LOLA; compressed products must be decoded upstream. */
export function decodeTiff(buffer: ArrayBuffer): NumericRaster {
  const view = new DataView(buffer),
    little = view.getUint16(0) === 0x4949;
  if ((!little && view.getUint16(0) !== 0x4d4d) || view.getUint16(2, little) !== 42)
    throw new RangeError('Expected baseline TIFF.');
  const ifd = view.getUint32(4, little),
    count = view.getUint16(ifd, little),
    tags = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12,
      tag = view.getUint16(entry, little),
      type = view.getUint16(entry + 2, little),
      length = view.getUint32(entry + 4, little),
      size = type === 3 ? 2 : type === 4 ? 4 : type === 1 ? 1 : 0;
    if (!size) continue;
    const offset = length * size <= 4 ? entry + 8 : view.getUint32(entry + 8, little);
    if (offset + length * size > buffer.byteLength)
      throw new RangeError('Invalid TIFF tag bounds.');
    tags.set(
      tag,
      Array.from({ length }, (_, j) =>
        type === 3
          ? view.getUint16(offset + j * 2, little)
          : type === 4
            ? view.getUint32(offset + j * 4, little)
            : view.getUint8(offset + j),
      ),
    );
  }
  const width = tags.get(256)?.[0] ?? 0,
    height = tags.get(257)?.[0] ?? 0,
    channels = tags.get(277)?.[0] ?? 1,
    bits = tags.get(258)?.[0] ?? 8,
    format = tags.get(339)?.[0] ?? 1,
    offsets = tags.get(273) ?? [],
    lengths = tags.get(279) ?? [];
  if (
    (tags.get(259)?.[0] ?? 1) !== 1 ||
    (tags.get(284)?.[0] ?? 1) !== 1 ||
    ![8, 16, 32, 64].includes(bits) ||
    (format === 3 && bits < 32) ||
    width < 1 ||
    height < 1 ||
    offsets.length !== lengths.length
  )
    throw new RangeError('Unsupported numeric TIFF layout/compression.');
  const bytes = bits / 8,
    values: number[] = [];
  for (let s = 0; s < offsets.length; s++)
    for (let i = 0; i < lengths[s]! / bytes; i++) {
      const offset = offsets[s]! + i * bytes;
      const value =
        format === 3
          ? bits === 32
            ? view.getFloat32(offset, little)
            : view.getFloat64(offset, little)
          : format === 2
            ? bits === 8
              ? view.getInt8(offset)
              : bits === 16
                ? view.getInt16(offset, little)
                : bits === 32
                  ? view.getInt32(offset, little)
                  : Number(view.getBigInt64(offset, little))
            : bits === 8
              ? view.getUint8(offset)
              : bits === 16
                ? view.getUint16(offset, little)
                : bits === 32
                  ? view.getUint32(offset, little)
                  : Number(view.getBigUint64(offset, little));
      values.push(value);
    }
  if (values.length !== width * height * channels || values.some((v) => !Number.isFinite(v)))
    throw new RangeError('Invalid TIFF sample count or nodata.');
  return { width, height, channels, values };
}
export function decodeNumericRaster(
  buffer: ArrayBuffer,
  format: 'fits' | 'tiff' | 'raw',
  raw?: {
    width: number;
    height: number;
    channels: number;
    bits: 16 | 32 | 64;
    floatingPoint: boolean;
    signed: boolean;
    littleEndian: boolean;
    offsetBytes: number;
  },
): NumericRaster {
  if (format === 'fits') return decodeFits(buffer);
  if (format === 'tiff') return decodeTiff(buffer);
  if (
    !raw ||
    buffer.byteLength < raw.offsetBytes + (raw.width * raw.height * raw.channels * raw.bits) / 8
  )
    throw new RangeError(
      'Raw/PDS raster requires explicit dimensions, type, byte order and data offset.',
    );
  const view = new DataView(buffer),
    values = Array.from({ length: raw.width * raw.height * raw.channels }, (_, i) => {
      const offset = raw.offsetBytes + (i * raw.bits) / 8;
      return raw.floatingPoint
        ? raw.bits === 32
          ? view.getFloat32(offset, raw.littleEndian)
          : view.getFloat64(offset, raw.littleEndian)
        : raw.bits === 16
          ? raw.signed
            ? view.getInt16(offset, raw.littleEndian)
            : view.getUint16(offset, raw.littleEndian)
          : raw.bits === 32
            ? raw.signed
              ? view.getInt32(offset, raw.littleEndian)
              : view.getUint32(offset, raw.littleEndian)
            : Number(
                raw.signed
                  ? view.getBigInt64(offset, raw.littleEndian)
                  : view.getBigUint64(offset, raw.littleEndian),
              );
    });
  return { width: raw.width, height: raw.height, channels: raw.channels, values };
}
/** Explicit scale/offset conversion; no sRGB-to-albedo assumption is made by this adapter. */
export function physicalField(
  raster: NumericRaster,
  metadata: Omit<RasterField, keyof NumericRaster>,
  scale = 1,
  offset = 0,
): RasterField {
  if (!Number.isFinite(scale) || !Number.isFinite(offset))
    throw new RangeError('Invalid physical sample conversion.');
  return validateField({
    ...metadata,
    ...raster,
    values: raster.values.map((v) => v * scale + offset),
  });
}
export function resizeRaster(raster: NumericRaster, width: number, height: number): NumericRaster {
  const values = Array<number>(width * height * raster.channels).fill(0);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * raster.width) / width),
        x1 = Math.max(x0 + 1, Math.floor(((x + 1) * raster.width) / width)),
        y0 = Math.floor((y * raster.height) / height),
        y1 = Math.max(y0 + 1, Math.floor(((y + 1) * raster.height) / height));
      for (let sy = y0; sy < Math.min(y1, raster.height); sy++)
        for (let sx = x0; sx < Math.min(x1, raster.width); sx++)
          for (let c = 0; c < raster.channels; c++)
            values[(y * width + x) * raster.channels + c]! +=
              raster.values[(sy * raster.width + sx) * raster.channels + c]! /
              ((x1 - x0) * (y1 - y0));
    }
  return { width, height, channels: raster.channels, values };
}
export function importRingProfile(
  rows: readonly { radiusKm: number; normalOpticalDepth: number }[],
  base: RingMedium,
  provenance: DataProvenance,
): RingMedium {
  if (
    rows.length < 2 ||
    rows.some(
      (v, i, a) =>
        !Number.isFinite(v.radiusKm) ||
        !Number.isFinite(v.normalOpticalDepth) ||
        v.normalOpticalDepth < 0 ||
        (i > 0 && v.radiusKm <= a[i - 1]!.radiusKm),
    )
  )
    throw new RangeError('Invalid occultation radial optical depth.');
  return {
    ...base,
    innerRadiusMeters: rows[0]!.radiusKm * 1000,
    outerRadiusMeters: rows[rows.length - 1]!.radiusKm * 1000,
    profile: rows.map((v) => ({
      radiusMeters: v.radiusKm * 1000,
      normalOpticalDepth: v.normalOpticalDepth,
    })),
    provenance,
  };
}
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
