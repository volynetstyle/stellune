// Static data: files under public/data, and the Milky Way and lunar albedo textures.
import type { AlbedoMap } from '../physics/moon.ts';
import { zodiacalLogS10 } from '../physics/sources.ts';
import { mipTexture, writeTextureInParts } from './gpu.ts';
import { toHalf } from './half.ts';
import type { DecodeJob } from './decode.worker.ts';
import type { MipLevel } from './milkyWayMap.ts';
import type { PlacePhysics } from '../physics/place.ts';
import type { Place } from './renderer.ts';

const base = import.meta.env.BASE_URL;

/** Requests the page started before its scripts loaded (src/site/pages.ts), by path under public/data. */
const prefetched = (globalThis as { stellunePrefetch?: Record<string, Promise<Response>> }).stellunePrefetch ?? {};

/** A file under public/data, or an error that names it. */
export async function dataFile(path: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const early = prefetched[path];
  delete prefetched[path];
  const response = await (early ?? fetch(`${base}data/${path}`, { signal }));
  if (!response.ok) throw new Error(`${path} unavailable`);
  return response.arrayBuffer();
}
/** A file of the sky data (public/data/sky: the star survey, its identities and the atlas catalogues). */
export const skyFile = (path: string, signal?: AbortSignal) => dataFile('sky/' + path, signal);

/** The nonuniform 11 × 19 zodiacal grid, interpolated in log brightness by the GPU. */
export function zodiacalTexture(device: GPUDevice) {
  const size = [11, 19] as const;
  const texture = device.createTexture({
    label: 'zodiacal light', size, format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture }, Uint16Array.from(zodiacalLogS10, toHalf), { bytesPerRow: size[0] * 2 }, size);
  return texture;
}

/** A job of decode.worker.ts, in a worker of its own. */
function decode<T>(job: DecodeJob): Promise<T> {
  const worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module', name: job.kind });
  return new Promise<T>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<{ result?: T; error?: string }>) =>
      data.error === undefined ? resolve(data.result!) : reject(new Error(data.error));
    worker.onerror = (event) => reject(new Error(event.message || `${job.kind}: decoding failed`));
    worker.postMessage(job);
  }).finally(() => worker.terminate());
}

/** createImageBitmap in a worker, or here if a worker cannot make one: the same decoder and options, so the same texels. */
export const bitmapOffThread = (image: Blob, options: ImageBitmapOptions) =>
  decode<ImageBitmap>({ kind: 'bitmap', image, options }).catch(() => createImageBitmap(image, options));

/** A place's atmosphere column and refraction table (src/physics/place.ts), computed in a worker. */
export const placePhysicsOffThread = (place: Place) =>
  decode<PlacePhysics>({ kind: 'place', site: place.site, eyeHeight: place.eyeHeight, atmosphere: place.atmosphere });

/**
 * The Milky Way map (tools/build-milkyway.mts) decoded to linear quantities: r = surface brightness in S10(V),
 * g = S10 × colour temperature / 10⁴ K (milkyWayMap.ts). The map is fetched, decoded and filtered in a worker
 * while the device starts.
 */
export async function loadMilkyWay(gpu: GPUDevice | Promise<GPUDevice>): Promise<GPUTexture> {
  const levels = await decode<MipLevel[]>({ kind: 'milky way', url: new URL(`${base}data/milkyway.avif`, location.href).href });
  const device = await gpu;
  const texture = device.createTexture({
    label: 'milky way', size: [levels[0]!.width, levels[0]!.height], format: 'rg16float', mipLevelCount: levels.length,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  for (const [mipLevel, { width, height, data }] of levels.entries())
    await writeTextureInParts(device, texture, mipLevel, data, width * 4, width, height);
  return texture;
}

/**
 * The LRO albedo map: an sRGB texture with mips for the disc, and a linear luminance map for the photometry, both
 * made in a worker. The image is fetched once, while the device starts.
 */
export async function loadMoonAlbedo(gpu: GPUDevice | Promise<GPUDevice>): Promise<{ texture: GPUTexture; map: AlbedoMap }> {
  const response = await fetch(`${base}textures/moon.jpg`);
  if (!response.ok) throw new Error('textures/moon.jpg unavailable');
  const image = await response.blob();
  const { map, levels } = await decode<{ map: AlbedoMap; levels: ImageBitmap[] }>({ kind: 'moon', image, width: 512, height: 256 });
  return { texture: await mipTexture(await gpu, 'moon albedo', levels, 'rgba8unorm-srgb'), map };
}
