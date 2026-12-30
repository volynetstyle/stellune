// AVIF encoding for the built textures: libavif + libaom as WebAssembly (@jsquash/avif, pinned), single-threaded, so
// the same pixels and options give the same bytes on every machine.
//
// Why not sharp's AVIF: it codes the alpha plane at the colour quality. A landscape's alpha is its coverage, the
// cut-out along the real horizon, and must stay exact (qualityAlpha 100 is lossless in libavif).
// Why AVIF over lossy WebP: WebP is 4:2:0 only. AVIF in 4:4:4 keeps every channel at full resolution, which data
// channels (the Milky Way's brightness and colour temperature) and fine ground detail both need; at equal or lower
// error against the build's own pixels it is 9–44 % smaller (the error figures are in the builders).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import decode, { init as initDecoder } from '@jsquash/avif/decode.js';
import encode, { init } from '@jsquash/avif/encode.js';

export interface AvifOptions {
  /** 0–100, libavif's colour quality. */
  quality: number;
  /** 100: the alpha plane is lossless. */
  qualityAlpha?: number;
  /** libaom speed, 0 (slowest, smallest) – 10. */
  speed?: number;
}

const compiled = async (codec: string) =>
  WebAssembly.compile(
    readFileSync(
      join(dirname(createRequire(import.meta.url).resolve('@jsquash/avif/package.json')), `codec/${codec}.wasm`),
    ),
  );
let ready: Promise<unknown> | undefined, reader: Promise<unknown> | undefined;

/**
 * The pixels of an AVIF, RGBA, 8 bits per channel. sharp must not read one where the answer matters: its build for ARM
 * (0.34.5, Linux) gives other colours in most of an image than its own build for x64 and every browser do.
 */
export async function fromAvif(bytes: Uint8Array) {
  await (reader ??= compiled('dec/avif_dec').then((module) => initDecoder(module)));
  const image = await decode(new Uint8Array(bytes).buffer);
  if (!image) throw new Error('Not an AVIF');
  return { data: image.data, width: image.width, height: image.height };
}

/** RGBA, 8 bits per channel, row-major, as 8-bit 4:4:4 AVIF. */
export async function toAvif(
  rgba: Uint8Array,
  width: number,
  height: number,
  options: AvifOptions,
): Promise<Uint8Array> {
  await (ready ??= compiled('enc/avif_enc').then((module) => init(module)));
  const data = new Uint8ClampedArray(rgba); // a copy, on its own ArrayBuffer
  const bytes = await encode(
    { data, width, height, colorSpace: 'srgb' },
    {
      quality: options.quality,
      qualityAlpha: options.qualityAlpha ?? -1,
      speed: options.speed ?? 4,
      subsample: 3,
      bitDepth: 8,
    },
  );
  return new Uint8Array(bytes);
}
