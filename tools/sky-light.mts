// The light of many stars as a smooth picture of the sky, without losing any of it: every star is spread around its place
// over a width that holds about CROWD stars of its brightness there. Where stars are many the picture is as fine as its
// pixels; where they are few it is wide enough not to show them one by one, blurred. The galactic plate carrée has
// l = 0 in the middle and growing to the left.
import { ICRS_TO_GALACTIC } from '../src/astro/sky.ts';
import { mul, type Vec3 } from '../src/astro/vec.ts';

/** Stars in the effective area of a Gaussian, 4πσ²: the light of equal stars is smooth to 1/√CROWD = 13 %. */
const CROWD = 60;
/** The narrowest width, in pixels; every further one is twice as wide. */
const FINEST = 0.6,
  WIDTHS = 8;
/** The order of the cells in which stars are counted (3.4′), and the coarsest they are counted in (14.7°). */
export const CELLS = 10;
const COARSEST = 2;

/** How wide the stars of one brightness are spread, by the cell of order CELLS they lie in. */
export function crowdWidths(counts: Float32Array): (cell: number) => number {
  const sums: Float32Array[] = [counts];
  for (let o = CELLS; o > COARSEST; o--) {
    const finer = sums[sums.length - 1]!,
      next = new Float32Array(finer.length / 4);
    for (let i = 0; i < finer.length; i++) next[i >>> 2]! += finer[i]!;
    sums.push(next);
  }
  return (cell) => {
    let k = 0;
    while (sums[k]![cell]! < CROWD && k < sums.length - 1) {
      cell >>>= 2;
      k++;
    }
    const sr = (4 * Math.PI) / sums[k]!.length;
    return Math.sqrt((CROWD * sr) / (4 * Math.PI * Math.max(sums[k]![cell]!, 1)));
  };
}

export class LightMap {
  /** Light not yet spread, by width: the light and its colour (light × mired) by pixel. */
  private readonly heaps: [Float32Array, Float32Array][];
  readonly width: number;
  readonly height: number;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.heaps = Array.from({ length: WIDTHS }, () => [new Float32Array(width * height), new Float32Array(width * height)]);
  }

  /** The pixel of an ICRS direction. */
  pixel(u: Vec3): number {
    const g = mul(ICRS_TO_GALACTIC, u);
    const x = 0.5 - Math.atan2(g[1], g[0]) / (2 * Math.PI),
      y = 0.5 - Math.asin(Math.max(-1, Math.min(1, g[2]))) / Math.PI;
    const { width: W, height: H } = this;
    return Math.min(H - 1, Math.floor(y * H)) * W + (((Math.floor(x * W) % W) + W) % W);
  }

  /** The two heaps between which a width (rad) lies, and the share of the wider: their variances add up to its own. */
  static between(sigma: number, height: number): [narrower: number, share: number] {
    const s = (sigma * height) / Math.PI / FINEST;
    if (!(s > 1)) return [0, 0];
    const k = Math.min(WIDTHS - 2, Math.floor(Math.log2(s)));
    return [k, Math.min(1, ((s / 2 ** k) ** 2 - 1) / 3)];
  }

  add(pixel: number, k: number, light: number, red: number) {
    this.heaps[k]![0][pixel]! += light;
    this.heaps[k]![1][pixel]! += red;
  }

  /** The surface brightness, light to a square degree, and the mean colour of it. */
  finish(): { light: Float32Array; colour: Float32Array } {
    const { width: W, height: H, heaps } = this;
    const sum = [new Float32Array(W * H), new Float32Array(W * H)];
    heaps.forEach((heap, k) => {
      if (!heap[0].some((x) => x > 0)) return;
      const sigma = FINEST * 2 ** k;
      heap.forEach((from, c) => {
        const down = columns(from, W, H, sigma);
        for (let y = 0; y < H; y++) {
          const kernel = gaussian(sigma / Math.cos((0.5 - (y + 0.5) / H) * Math.PI), W / 2 - 1),
            reach = kernel.length - 1;
          const row = new Float32Array(W + 2 * reach);
          for (let x = 0; x < row.length; x++) row[x] = down[y * W + ((x - reach + W) % W)]!;
          for (let x = 0; x < W; x++) {
            let s = kernel[0]! * row[x + reach]!;
            for (let j = 1; j <= reach; j++) s += kernel[j]! * (row[x + reach - j]! + row[x + reach + j]!);
            sum[c]![y * W + x]! += s;
          }
        }
      });
    });
    const [light, red] = sum as [Float32Array, Float32Array];
    const colour = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      const area = rowArea(y, W, H);
      for (let i = y * W; i < (y + 1) * W; i++) {
        colour[i] = light[i]! > 0 ? red[i]! / light[i]! : 200;
        light[i]! /= area;
      }
    }
    return { light, colour };
  }
}

/** Square degrees in a pixel of row y. */
export const rowArea = (y: number, W: number, H: number) =>
  (((2 * Math.PI) / W) * (Math.sin((0.5 - y / H) * Math.PI) - Math.sin((0.5 - (y + 1) / H) * Math.PI)) * 180 ** 2) / Math.PI ** 2;

/** Half a Gaussian whose whole sums to one. */
function gaussian(sigma: number, most: number): Float64Array {
  const reach = Math.min(most, Math.ceil(3.5 * sigma));
  const k = Float64Array.from({ length: reach + 1 }, (_, i) => Math.exp((-i * i) / (2 * sigma * sigma)));
  let sum = k[0]!;
  for (let i = 1; i <= reach; i++) sum += 2 * k[i]!;
  return k.map((x) => x / sum);
}

/** Spread along the columns. Past a pole a column goes on as the opposite one. */
function columns(from: Float32Array, W: number, H: number, sigma: number): Float32Array {
  const kernel = gaussian(sigma, H - 1),
    to = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let j = 1 - kernel.length; j < kernel.length; j++) {
      const w = kernel[Math.abs(j)]!,
        beyond = y + j < 0 || y + j >= H,
        row = y + j < 0 ? -1 - y - j : y + j >= H ? 2 * H - 1 - y - j : y + j;
      const a = y * W,
        b = row * W;
      if (!beyond) for (let x = 0; x < W; x++) to[a + x]! += w * from[b + x]!;
      else for (let x = 0; x < W; x++) to[a + x]! += w * from[b + ((x + W / 2) % W)]!;
    }
  return to;
}
