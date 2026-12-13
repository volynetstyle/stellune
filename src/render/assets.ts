// Static data: files under public/data, and the Milky Way and lunar albedo textures.
import type { AlbedoMap } from '../physics/moon.ts';
import { zodiacalLogS10 } from '../physics/sources.ts';
import { imageTexture } from './gpu.ts';

const base = import.meta.env.BASE_URL;

/** A file under public/data, or an error that names it. */
export async function dataFile(path: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(`${base}data/${path}`, { signal });
  if (!response.ok) throw new Error(`${path} unavailable`);
  return response.arrayBuffer();
}
/** A file of the sky data (public/data/sky: the star survey, its identities and the atlas catalogues). */
export const skyFile = (path: string, signal?: AbortSignal) => dataFile('sky/' + path, signal);

/** IEEE half from a float (round to nearest even), for rg16float uploads. */
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function toHalf(x: number): number {
  f32[0] = x;
  const b = u32[0]!;
  const sign = (b >>> 16) & 0x8000;
  const exp = (b >>> 23) & 0xff;
  let mant = b & 0x7fffff;
  if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0);
  let e = exp - 127 + 15;
  if (e >= 31) return sign | 0x7c00;
  if (e <= 0) {
    if (e < -10) return sign;
    mant |= 0x800000;
    const shift = 14 - e;
    let h = mant >>> shift;
    const rem = mant & ((1 << shift) - 1), half = 1 << (shift - 1);
    if (rem > half || (rem === half && h & 1)) h++;
    return sign | h;
  }
  let h = (e << 10) | (mant >>> 13);
  const rem = mant & 0x1fff;
  if (rem > 0x1000 || (rem === 0x1000 && h & 1)) h++;
  return sign | h;
}

/** The nonuniform 11 × 19 zodiacal grid, interpolated in log brightness by the GPU. */
export function zodiacalTexture(device: GPUDevice) {
  const size = [11, 19] as const;
  const texture = device.createTexture({
    label: 'zodiacal light', size, format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  device.queue.writeTexture({ texture }, Uint16Array.from(zodiacalLogS10, toHalf), { bytesPerRow: size[0] * 2 }, size);
  return texture;
}

async function decodePixels(image: string | Blob, width?: number, height?: number) {
  const blob = typeof image === 'string' ? await (await fetch(image)).blob() : image;
  const bitmap = await createImageBitmap(blob, {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
    ...(width && height ? { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' as const } : {}),
  });
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return { data, ...size };
}

/**
 * The Milky Way map (tools/build-milkyway.mts) decoded to linear quantities: r = surface brightness in S10(V),
 * g = S10 × colour temperature / 10⁴ K. Both are additive, so the box-filtered mip chain is exact.
 * The map is fetched and decoded while the device starts.
 */
export async function loadMilkyWay(gpu: GPUDevice | Promise<GPUDevice>): Promise<GPUTexture> {
  const { data, width, height } = await decodePixels(`${base}data/milkyway.webp`);
  let w = width, h = height;
  let level = new Float32Array(w * h * 2);
  const brightness = Float32Array.from({ length: 256 }, (_, code) => 10 ** (1 + 2.7 * code / 255));
  for (let i = 0; i < w * h; i++) {
    const s10 = brightness[data[i * 4]!]!;
    const temperature = 2500 + (9500 * data[i * 4 + 1]!) / 255;
    level[i * 2] = s10;
    level[i * 2 + 1] = (s10 * temperature) / 1e4;
  }
  const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
  const device = await gpu;
  const texture = device.createTexture({
    label: 'milky way', size: [w, h], format: 'rg16float', mipLevelCount: levels,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  for (let m = 0; m < levels; m++) {
    const half = new Uint16Array(w * h * 2);
    for (let i = 0; i < half.length; i++) half[i] = toHalf(level[i]!);
    device.queue.writeTexture({ texture, mipLevel: m }, half, { bytesPerRow: w * 4 }, [w, h]);
    if (m === levels - 1) break;
    const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1);
    const next = new Float32Array(nw * nh * 2);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++)
        for (let c = 0; c < 2; c++) {
          let sum = 0, n = 0;
          for (let dy = 0; dy < 2; dy++)
            for (let dx = 0; dx < 2; dx++) {
              const sx = Math.min(w - 1, x * 2 + dx), sy = Math.min(h - 1, y * 2 + dy);
              sum += level[(sy * w + sx) * 2 + c]!;
              n++;
            }
          next[(y * nw + x) * 2 + c] = sum / n;
        }
    level = next;
    w = nw;
    h = nh;
  }
  return texture;
}

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/**
 * The LRO albedo map: an sRGB texture with mips for the disc, and a linear luminance map for the photometry. The
 * image is fetched once, while the device starts.
 */
export async function loadMoonAlbedo(gpu: GPUDevice | Promise<GPUDevice>): Promise<{ texture: GPUTexture; map: AlbedoMap }> {
  const response = await fetch(`${base}textures/moon.jpg`);
  if (!response.ok) throw new Error('textures/moon.jpg unavailable');
  const image = await response.blob();
  const { data, width, height } = await decodePixels(image, 512, 256);
  const texture = await imageTexture(await gpu, 'moon albedo', image, 'rgba8unorm-srgb');
  const luminance = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    luminance[i] = 0.2126 * srgbToLinear(data[i * 4]! / 255) + 0.7152 * srgbToLinear(data[i * 4 + 1]! / 255)
      + 0.0722 * srgbToLinear(data[i * 4 + 2]! / 255);
  }
  return { texture, map: { width, height, luminance } };
}
