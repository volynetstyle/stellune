// The starlight that no star of the survey brings, as linear quantities (tools/build-milkyway.mts): r = surface brightness
// in S10(V), g = S10 × 10⁴ K / T. Both are additive, so the box-filtered mip chain is exact.
import { toHalf } from './half.ts';

/** What the codes of the picture's red and green stand for: S10 = floor · 10^(decades · R / 255), 10⁴ K / T from cool.x to cool.y. */
export const STARLIGHT = { width: 4096, height: 2048, floor: 1.5, decades: 3.6, cool: [0.8, 4] } as const;
/**
 * The light of the survey's own levels (tools/build-milkyway.mts), four pictures one under another in S10 by the same rule, and
 * code 0 is no light. The stars of each catalogue have a file, for their licences differ, and floors by how much they bring. Their
 * bands in V (the last one ends where the survey does) and the mean colour of each, 10⁴ K / T.
 */
export const LEVEL_LIGHT = {
  width: 512,
  height: 256,
  floor: { hyg: 0.005, gaia: 0.5 },
  decades: { hyg: 4, gaia: 3 },
  bands: [6, 8, 9, 10.5, 12],
  cool: [1.77, 1.82, 1.85, 1.99],
} as const;

export interface MipLevel {
  width: number;
  height: number;
  /** rg16float texels. */
  data: Uint16Array<ArrayBuffer>;
}

/** S10 of a code of LEVEL_LIGHT. */
export const levelS10 = (code: number, from: 'hyg' | 'gaia') =>
  code && LEVEL_LIGHT.floor[from] * 10 ** ((LEVEL_LIGHT.decades[from] * code) / 255);

/** The four pictures of LEVEL_LIGHT as one, a channel each, the catalogues together: rgba16float texels. */
export function levelLight(hyg: ArrayLike<number>, gaia: ArrayLike<number>): Uint16Array<ArrayBuffer> {
  const { width, height } = LEVEL_LIGHT,
    size = width * height;
  for (const { length } of [hyg, gaia])
    if (length !== 16 * size) throw new Error('Unexpected size of the light of the levels');
  const [a, b] = (['hyg', 'gaia'] as const).map((from) =>
    Float64Array.from({ length: 256 }, (_, code) => levelS10(code, from)),
  ) as [Float64Array, Float64Array];
  return Uint16Array.from({ length: 4 * size }, (_, i) => {
    const at = 4 * ((i & 3) * size + (i >> 2));
    return toHalf(a[hyg[at]!]! + b[gaia[at]!]!);
  });
}

/** Every mip level, from the decoded RGBA bytes. Pure: it runs in a worker (decode.worker.ts). */
export function milkyWayLevels(rgba: ArrayLike<number>, width: number, height: number): MipLevel[] {
  const { floor, decades, cool } = STARLIGHT;
  // Level 0 depends on (r) and (r, g) only: the floats and halves of every code, computed once.
  const brightness64 = Array.from({ length: 256 }, (_, code) => floor * 10 ** ((decades * code) / 255));
  const brightness = Float32Array.from(brightness64);
  const halfBrightness = Uint16Array.from(brightness, toHalf);
  const colour = new Float32Array(65536),
    halfColour = new Uint16Array(65536);
  for (let r = 0; r < 256; r++)
    for (let g = 0; g < 256; g++) {
      colour[(r << 8) | g] = brightness64[r]! * (cool[0] + ((cool[1] - cool[0]) * g) / 255);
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
