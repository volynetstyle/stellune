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
    this.heaps = Array.from({ length: WIDTHS }, () => [
      new Float32Array(width * height),
      new Float32Array(width * height),
    ]);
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

  /**
   * The surface brightness, light to a square degree, and the mean colour of it. A star's light falls off with the angle θ
   * from it as exp(−(1 − cos θ) / σ²), a Gaussian on the sphere, the same at a pole of the map as at its equator. Between
   * two rows of the map that is a function of the difference in longitude alone, exp(κ cos Δl) with κ = cos b cos b′ / σ²,
   * and its waves are the Bessel functions I_m(κ): so each row is taken apart into waves, and every pair of rows near
   * enough is multiplied wave by wave.
   */
  finish(): { light: Float32Array; colour: Float32Array } {
    const { width: W, height: H, heaps } = this,
      latitude = (y: number) => (0.5 - (y + 0.5) / H) * Math.PI,
      areas = Float64Array.from({ length: H }, (_, y) => rowArea(y, W, H)),
      wave = waves(W);
    // Light is the real part and colour the imaginary one, for no factor here mixes them.
    const re = new Float64Array(W * H),
      im = new Float64Array(W * H);
    heaps.forEach((heap, k) => {
      if (!heap[0].some((x) => x > 0)) return;
      const sigma = (FINEST * 2 ** k * Math.PI) / H,
        reach = Math.ceil(5.7 * FINEST * 2 ** k),
        share = new Float64Array(W / 2 + 1),
        [a, b] = [new Float64Array(W), new Float64Array(W)];
      for (let from = 0; from < H; from++) {
        a.set(heap[0].subarray(from * W, (from + 1) * W));
        b.set(heap[1].subarray(from * W, (from + 1) * W));
        if (!a.some((x) => x > 0)) continue;
        wave(a, b);
        const rows: { to: number; share: Float64Array; most: number }[] = [];
        let all = 0;
        for (let to = Math.max(0, from - reach); to <= Math.min(H - 1, from + reach); to++) {
          const [p, q] = [latitude(from), latitude(to)],
            fall = Math.exp((Math.cos(p - q) - 1) / sigma ** 2),
            most = bessel((Math.cos(p) * Math.cos(q)) / sigma ** 2, share);
          rows.push({ to, share: share.slice(0, most + 1).map((x) => x * fall), most });
          all += fall * share[0]! * W * areas[to]!;
        }
        for (const { to, share, most } of rows)
          for (let m = 0; m <= most; m++) {
            const s = share[m]! / all;
            for (const i of m && 2 * m < W ? [m, W - m] : [m]) {
              re[to * W + i]! += s * a[i]!;
              im[to * W + i]! += s * b[i]!;
            }
          }
      }
    });
    const light = new Float32Array(W * H),
      colour = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      // Backward is forward with the parts exchanged. Both leave the sum of W values where one belongs, and so does `share`.
      const a = re.subarray(y * W, (y + 1) * W),
        b = im.subarray(y * W, (y + 1) * W);
      wave(b, a);
      for (let x = 0; x < W; x++) {
        light[y * W + x] = Math.max(0, a[x]!);
        colour[y * W + x] = a[x]! > 0 ? b[x]! / a[x]! : 200;
      }
    }
    return { light, colour };
  }
}

/** Square degrees in a pixel of row y. */
export const rowArea = (y: number, W: number, H: number) =>
  (((2 * Math.PI) / W) * (Math.sin((0.5 - y / H) * Math.PI) - Math.sin((0.5 - (y + 1) / H) * Math.PI)) * 180 ** 2) /
  Math.PI ** 2;

/**
 * The waves m = 0 … W/2 of exp(κ (cos Δl − 1)) as it is at W places around: I_m(κ) / e^κ, with the waves too short for W
 * places added to those they look like there. Returns the last wave that has anything. I_m come from the shortest down
 * (Miller), and I_0 + 2 Σ I_m = e^κ gives their scale.
 */
export function bessel(kappa: number, into: Float64Array): number {
  const half = into.length - 1,
    last = Math.ceil(6.5 * Math.sqrt(kappa)) + 8,
    all = new Float64Array(last + 2);
  all[last] = 1e-200;
  let sum = 0;
  for (let m = last; m > 0; m--) {
    sum += 2 * all[m]!;
    all[m - 1] = all[m + 1]! + ((2 * m) / kappa) * all[m]!;
  }
  sum += all[0]!;
  into.fill(0);
  for (let m = 0; m <= last; m++) {
    const x = m % (2 * half),
      at = x > half ? 2 * half - x : x;
    // At 0 and W/2 the waves m and −m are one.
    into[at]! += ((m && (at === 0 || at === half) ? 2 : 1) * all[m]!) / sum;
  }
  return Math.min(half, last);
}

/** Takes W complex values, a power of two, apart into their waves, in place. */
function waves(W: number): (re: Float64Array, im: Float64Array) => void {
  const cos = Float64Array.from({ length: W / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / W)),
    sin = Float64Array.from({ length: W / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / W));
  return (re, im) => {
    for (let i = 1, j = 0; i < W; i++) {
      let bit = W >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j]!, re[i]!];
        [im[i], im[j]] = [im[j]!, im[i]!];
      }
    }
    for (let size = 2; size <= W; size *= 2)
      for (let start = 0; start < W; start += size)
        for (let k = 0; k < size / 2; k++) {
          const c = cos[(k * W) / size]!,
            s = sin[(k * W) / size]!,
            i = start + k,
            j = i + size / 2,
            x = re[j]! * c - im[j]! * s,
            y = re[j]! * s + im[j]! * c;
          re[j] = re[i]! - x;
          im[j] = im[i]! - y;
          re[i]! += x;
          im[i]! += y;
        }
  };
}
