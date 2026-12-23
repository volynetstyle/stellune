// The map of the lunar surface (public/textures/moon.webp, tools/data/textures.md): the photopic reflectance of each place at
// i = 30°, e = 0°, g = 30°, relative, coded in 8 bits by its logarithm. It holds no colour and no light.
import type { AlbedoMap } from '../physics/moon.ts';
import { toHalf } from './half.ts';

const LOW = 0.3784805616198869,
  RATIO = 6.561899518748561;
/** The reflectance of every code, 1 at the median of the Moon. */
const reflectance = Float32Array.from({ length: 256 }, (_, code) => LOW * RATIO ** (code / 255));

export interface MoonLevel {
  width: number;
  height: number;
  /** r16float texels. */
  data: Uint16Array<ArrayBuffer>;
}

/**
 * The mip chain of the reflectance itself, and the level MAP_LEVEL for the disc's integral, from the decoded RGBA bytes. Pure: it
 * runs in a worker (decode.worker.ts).
 */
export function moonLevels(rgba: ArrayLike<number>, width: number, height: number) {
  const halves = Uint16Array.from(reflectance, toHalf);
  let w = width,
    h = height,
    level = new Float32Array(w * h);
  const first = new Uint16Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const code = rgba[i * 4]!;
    level[i] = reflectance[code]!;
    first[i] = halves[code]!;
  }
  const levels: MoonLevel[] = [{ width: w, height: h, data: first }];
  let map: AlbedoMap = { width: w, height: h, luminance: level };
  for (let m = 1; m <= Math.floor(Math.log2(Math.max(width, height))); m++) {
    const nw = Math.max(1, w >> 1),
      nh = Math.max(1, h >> 1),
      next = new Float32Array(nw * nh);
    const right = w > 1 ? 1 : 0,
      down = h > 1 ? w : 0;
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        const k = 2 * y * w + 2 * x;
        next[y * nw + x] = (level[k]! + level[k + right]! + level[k + down]! + level[k + down + right]!) / 4;
      }
    level = next;
    w = nw;
    h = nh;
    levels.push({ width: w, height: h, data: Uint16Array.from(level, toHalf) });
    if (m === MAP_LEVEL) map = { width: w, height: h, luminance: level };
  }
  return { levels, map };
}
/** 512 × 256 of 2048 × 1024. */
const MAP_LEVEL = 2;
