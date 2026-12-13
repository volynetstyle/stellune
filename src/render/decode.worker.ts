// Work kept off the main thread: the Milky Way map with its mip chain (about a second on a phone), the lunar
// luminance map with the mip chain of the lunar texture (resampling an ImageBitmap runs on the thread that asks for
// it), a landscape's image (an ImageBitmap made with options is finished on the thread that asks for it: ~220 ms
// for 8192 × 2816 at a phone's speed) and a place's atmosphere column and refraction table (src/physics/place.ts).
// Each request is one job; the reply carries its result or an error.
import type { Site } from '../astro/earth.ts';
import type { AtmosphereSettings } from '../physics/atmosphere.ts';
import { placePhysics } from '../physics/place.ts';
import { milkyWayLevels } from './milkyWayMap.ts';

export type DecodeJob =
  | { kind: 'milky way'; url: string }
  | { kind: 'moon'; image: Blob; width: number; height: number }
  | { kind: 'bitmap'; image: Blob; options: ImageBitmapOptions }
  | { kind: 'place'; site: Site; eyeHeight: number; atmosphere: AtmosphereSettings };

async function pixels(image: Blob, width?: number, height?: number) {
  const bitmap = await createImageBitmap(image, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
    ...(width && height ? { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' as const } : {}),
  });
  const size = { width: bitmap.width, height: bitmap.height };
  const ctx = new OffscreenCanvas(size.width, size.height).getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { data: ctx.getImageData(0, 0, size.width, size.height).data, ...size };
}

/** The image and its mip chain, each level resampled from the full image by the browser (high quality). */
async function mipChain(image: Blob): Promise<ImageBitmap[]> {
  const base = await createImageBitmap(image, { colorSpaceConversion: 'none' });
  const levels = [base];
  for (let level = 1; level <= Math.floor(Math.log2(Math.max(base.width, base.height))); level++) {
    const width = Math.max(1, base.width >> level), height = Math.max(1, base.height >> level);
    levels.push(await createImageBitmap(base, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' }));
  }
  return levels;
}

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linear = Float64Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));

async function run(job: DecodeJob): Promise<[unknown, Transferable[]]> {
  if (job.kind === 'place') {
    const p = placePhysics(job.site, job.eyeHeight, job.atmosphere);
    return [p, [p.table.buffer, p.apparent.buffer, p.refraction.buffer]];
  }
  if (job.kind === 'bitmap') {
    const bitmap = await createImageBitmap(job.image, job.options);
    return [bitmap, [bitmap]];
  }
  if (job.kind === 'milky way') {
    const response = await fetch(job.url);
    if (!response.ok) throw new Error('data/milkyway.avif unavailable');
    const { data, width, height } = await pixels(await response.blob());
    const levels = milkyWayLevels(data, width, height);
    return [levels, levels.map((l) => l.data.buffer)];
  }
  const { data, width, height } = await pixels(job.image, job.width, job.height);
  const luminance = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++)
    luminance[i] = 0.2126 * linear[data[i * 4]!]! + 0.7152 * linear[data[i * 4 + 1]!]! + 0.0722 * linear[data[i * 4 + 2]!]!;
  const levels = await mipChain(job.image);
  return [{ map: { width, height, luminance }, levels }, [luminance.buffer, ...levels]];
}

self.onmessage = async (event: MessageEvent<DecodeJob>) => {
  try {
    const [result, transfer] = await run(event.data);
    self.postMessage({ result }, { transfer });
  } catch (error) {
    self.postMessage({ error: String((error as Error).message ?? error) });
  }
};
