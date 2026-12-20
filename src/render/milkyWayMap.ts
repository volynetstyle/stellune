// The Milky Way map (tools/build-milkyway.mts) as linear quantities: r = surface brightness in S10(V),
// g = S10 × colour temperature / 10⁴ K. Both are additive, so the box-filtered mip chain is exact.
import { toHalf } from './half.ts';

export interface MipLevel {
  width: number;
  height: number;
  /** rg16float texels. */
  data: Uint16Array<ArrayBuffer>;
}

/** Every mip level, from the decoded RGBA bytes. Pure: it runs in a worker (decode.worker.ts). */
export function milkyWayLevels(rgba: ArrayLike<number>, width: number, height: number): MipLevel[] {
  // Level 0 depends on (r) and (r, g) only: the floats and halves of every code, computed once.
  const brightness = Float32Array.from({ length: 256 }, (_, code) => 10 ** (1 + (2.7 * code) / 255));
  const brightness64 = Array.from({ length: 256 }, (_, code) => 10 ** (1 + (2.7 * code) / 255));
  const halfBrightness = Uint16Array.from(brightness, toHalf);
  const colour = new Float32Array(65536),
    halfColour = new Uint16Array(65536);
  for (let r = 0; r < 256; r++)
    for (let g = 0; g < 256; g++) {
      const temperature = 2500 + (9500 * g) / 255;
      colour[(r << 8) | g] = (brightness64[r]! * temperature) / 1e4;
      halfColour[(r << 8) | g] = toHalf(colour[(r << 8) | g]!);
    }

  let w = width,
    h = height;
  let level = new Float32Array(w * h * 2);
  const first = new Uint16Array(w * h * 2);
  for (let i = 0; i < w * h; i++) {
    const r = rgba[i * 4]!,
      rg = (r << 8) | rgba[i * 4 + 1]!;
    level[i * 2] = brightness[r]!;
    level[i * 2 + 1] = colour[rg]!;
    first[i * 2] = halfBrightness[r]!;
    first[i * 2 + 1] = halfColour[rg]!;
  }
  const levels: MipLevel[] = [{ width: w, height: h, data: first }];
  const count = Math.floor(Math.log2(Math.max(w, h))) + 1;
  for (let m = 1; m < count; m++) {
    const nw = Math.max(1, w >> 1),
      nh = Math.max(1, h >> 1);
    const next = new Float32Array(nw * nh * 2);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++)
        for (let c = 0; c < 2; c++) {
          let sum = 0;
          for (let dy = 0; dy < 2; dy++)
            for (let dx = 0; dx < 2; dx++) {
              const sx = Math.min(w - 1, x * 2 + dx),
                sy = Math.min(h - 1, y * 2 + dy);
              sum += level[(sy * w + sx) * 2 + c]!;
            }
          next[(y * nw + x) * 2 + c] = sum / 4;
        }
    level = next;
    w = nw;
    h = nh;
    levels.push({ width: w, height: h, data: Uint16Array.from(level, toHalf) });
  }
  return levels;
}
