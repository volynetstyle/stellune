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
function exactInteger(value: bigint): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result))
    throw new RangeError('Integer raster sample exceeds Float64 exact integer range.');
  return result;
}
/** FITS primary/IMAGE HDUs, integer and IEEE samples, BSCALE/BZERO and BLANK. No colour inference. */
export function decodeFits(buffer: ArrayBuffer, hdu = 0): NumericRaster {
  if (!Number.isSafeInteger(hdu) || hdu < 0) throw new RangeError('Invalid FITS HDU index.');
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
    const extension = header.get('XTENSION')?.replace(/^'|'$/g, '').trim();
    if (
      (index === 0 && header.get('SIMPLE') !== 'T') ||
      (extension !== undefined && extension !== 'IMAGE') ||
      Number(header.get('PCOUNT') ?? 0) !== 0 ||
      Number(header.get('GCOUNT') ?? 1) !== 1
    )
      throw new RangeError('FITS decoder supports primary and IMAGE HDUs without random groups.');
    const data = offset + Math.ceil((cursor - offset) / 2880) * 2880,
      bitpix = Number(header.get('BITPIX')),
      axes = Number(header.get('NAXIS')),
      width = axes >= 1 ? Number(header.get('NAXIS1') ?? 0) : 0,
      height = axes >= 2 ? Number(header.get('NAXIS2') ?? 0) : 1,
      channels = axes >= 3 ? Number(header.get('NAXIS3') ?? 0) : 1,
      count = width * height * channels;
    if (
      ![8, 16, 32, 64, -32, -64].includes(bitpix) ||
      !Number.isInteger(axes) ||
      axes < 0 ||
      axes > 3 ||
      ![width, height, channels].every((v) => Number.isSafeInteger(v) && v >= 0) ||
      (axes >= 1 && width < 1) ||
      (axes >= 2 && height < 1) ||
      (axes === 3 && channels < 1) ||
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
      if (!Number.isFinite(scale) || !Number.isFinite(zero))
        throw new RangeError('Invalid FITS scaling.');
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
                      ? exactInteger(view.getBigInt64(at))
                      : bitpix === -32
                        ? view.getFloat32(at)
                        : view.getFloat64(at);
          if (v === blank || !Number.isFinite(v))
            throw new RangeError(
              'FITS missing samples require an explicit mask/inpainting preprocessing step.',
            );
          values[p * channels + c] = v * scale + zero;
          if (!Number.isFinite(values[p * channels + c]))
            throw new RangeError('Non-finite scaled FITS sample.');
        }
      return { width, height, channels, values };
    }
    offset = data + Math.ceil((count * bytes) / 2880) * 2880;
  }
  throw new RangeError('FITS HDU was not found.');
}
/** Baseline uncompressed numeric TIFF strips, used by NASA LOLA; compressed products must be decoded upstream. */
export function decodeTiff(buffer: ArrayBuffer): NumericRaster {
  if (buffer.byteLength < 8) throw new RangeError('Truncated TIFF header.');
  const view = new DataView(buffer),
    little = view.getUint16(0) === 0x4949;
  if ((!little && view.getUint16(0) !== 0x4d4d) || view.getUint16(2, little) !== 42)
    throw new RangeError('Expected baseline TIFF.');
  const ifd = view.getUint32(4, little);
  if (ifd + 2 > buffer.byteLength) throw new RangeError('Invalid TIFF directory.');
  const count = view.getUint16(ifd, little),
    tags = new Map<number, number[]>();
  if (ifd + 2 + count * 12 + 4 > buffer.byteLength)
    throw new RangeError('Truncated TIFF directory.');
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
    ![1, 2, 3].includes(format) ||
    channels < 1 ||
    !Number.isSafeInteger(width * height * channels) ||
    (tags.get(258)?.some((v) => v !== bits) ?? false) ||
    (tags.get(339)?.some((v) => v !== format) ?? false) ||
    width < 1 ||
    height < 1 ||
    !offsets.length ||
    offsets.length !== lengths.length ||
    offsets.some(
      (offset, i) => offset + lengths[i]! > buffer.byteLength || lengths[i]! % (bits / 8) !== 0,
    )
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
                  : exactInteger(view.getBigInt64(offset, little))
            : bits === 8
              ? view.getUint8(offset)
              : bits === 16
                ? view.getUint16(offset, little)
                : bits === 32
                  ? view.getUint32(offset, little)
                  : exactInteger(view.getBigUint64(offset, little));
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
    format !== 'raw' ||
    ![raw.width, raw.height, raw.channels].every((v) => Number.isSafeInteger(v) && v > 0) ||
    !Number.isSafeInteger(raw.width * raw.height * raw.channels) ||
    !Number.isSafeInteger(raw.offsetBytes) ||
    raw.offsetBytes < 0 ||
    ![16, 32, 64].includes(raw.bits) ||
    (raw.floatingPoint && raw.bits === 16) ||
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
            : exactInteger(
                raw.signed
                  ? view.getBigInt64(offset, raw.littleEndian)
                  : view.getBigUint64(offset, raw.littleEndian),
              );
    });
  if (values.some((v) => !Number.isFinite(v)))
    throw new RangeError('Non-finite numeric raster sample.');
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
  if (
    ![width, height, raster.width, raster.height, raster.channels].every(
      (v) => Number.isSafeInteger(v) && v > 0,
    ) ||
    raster.values.length !== raster.width * raster.height * raster.channels ||
    raster.values.some((v) => !Number.isFinite(v))
  )
    throw new RangeError('Invalid numeric raster dimensions or samples.');
  const values = Array<number>(width * height * raster.channels).fill(0);
  const area = ((raster.width / width) * raster.height) / height;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const x0 = (x * raster.width) / width,
        x1 = ((x + 1) * raster.width) / width,
        y0 = (y * raster.height) / height,
        y1 = ((y + 1) * raster.height) / height;
      for (let sy = Math.floor(y0); sy < Math.min(Math.ceil(y1), raster.height); sy++)
        for (let sx = Math.floor(x0); sx < Math.min(Math.ceil(x1), raster.width); sx++)
          for (let c = 0; c < raster.channels; c++)
            values[(y * width + x) * raster.channels + c]! +=
              (raster.values[(sy * raster.width + sx) * raster.channels + c]! *
                (Math.min(x1, sx + 1) - Math.max(x0, sx)) *
                (Math.min(y1, sy + 1) - Math.max(y0, sy))) /
              area;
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
    !['linear', 'nearest'].includes(state.interpolation) ||
    state.epochs.some(
      (v, i, a) =>
        !Number.isFinite(v.epoch.julianDay) ||
        v.epoch.scale !== 'TDB' ||
        v.opticalDepth.semantic !== 'optical-depth' ||
        v.opticalDepth.channels !== 1 ||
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
