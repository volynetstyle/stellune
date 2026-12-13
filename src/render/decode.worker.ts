// Image work kept off the main thread: the Milky Way map with its mip chain (about a second on a phone), and the
// lunar luminance map. Each request is one job; the reply carries its result or an error.
import { milkyWayLevels } from './milkyWayMap.ts';

export type DecodeJob = { kind: 'milky way'; url: string } | { kind: 'moon'; image: Blob; width: number; height: number };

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

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linear = Float64Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));

async function run(job: DecodeJob): Promise<[unknown, Transferable[]]> {
  if (job.kind === 'milky way') {
    const response = await fetch(job.url);
    if (!response.ok) throw new Error('data/milkyway.webp unavailable');
    const { data, width, height } = await pixels(await response.blob());
    const levels = milkyWayLevels(data, width, height);
    return [levels, levels.map((l) => l.data.buffer)];
  }
  const { data, width, height } = await pixels(job.image, job.width, job.height);
  const luminance = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++)
    luminance[i] = 0.2126 * linear[data[i * 4]!]! + 0.7152 * linear[data[i * 4 + 1]!]! + 0.0722 * linear[data[i * 4 + 2]!]!;
  return [{ width, height, luminance }, [luminance.buffer]];
}

self.onmessage = async (event: MessageEvent<DecodeJob>) => {
  try {
    const [result, transfer] = await run(event.data);
    self.postMessage({ result }, { transfer });
  } catch (error) {
    self.postMessage({ error: String((error as Error).message ?? error) });
  }
};
