// The eye in front of the screen in Float64: the published model that meter.wgsl and adapt.wgsl approximate, on every
// pixel, with the whole transfer function of the optics in place of Gaussians on three grids.
// Vangorp et al. (2015), model 7, as its authors run it in HDR-VDP-3 (hdrvdp_mtf.m, hdrvdp_local_adapt.m).

/** Degrees of a CSS pixel at W3C's reference distance. */
export const PIXEL = (2 * Math.atan(0.5 / (96 * 28)) * 180) / Math.PI;
const A = [
  0.9972737002377707 * 0.426,
  0.9972737002377707 * 0.574,
  (1 - 0.9972737002377707) * 0.061466549455263,
  (1 - 0.9972737002377707) * (1 - 0.061466549455263),
];
const B = [0.028, 0.37, 37, 360];
const SIGMA = 10 ** -0.781367;
/** The transfer function of the eye's optics, and the pooling of the light over the retina. */
const otf = (rho: number) => A.reduce((s, a, i) => s + a * Math.exp(-B[i]! * rho), 0);
const pooling = (rho: number) => Math.exp(-2 * (Math.PI * SIGMA * rho) ** 2);

/** In-place radix-2 transforms of `lines` lines at once: n samples each, `step` apart, the lines `next` apart. */
function fft(re: Float64Array, im: Float64Array, n: number, step: number, lines: number, next: number, sign: number) {
  const swap = (v: Float64Array, a: number, b: number) => {
    const kept = v[a]!;
    v[a] = v[b]!;
    v[b] = kept;
  };
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j)
      for (let l = 0; l < lines; l++) {
        swap(re, i * step + l * next, j * step + l * next);
        swap(im, i * step + l * next, j * step + l * next);
      }
  }
  const cos = Float64Array.from({ length: n / 2 }, (_, k) => Math.cos((2 * Math.PI * k) / n)),
    sin = Float64Array.from({ length: n / 2 }, (_, k) => sign * Math.sin((2 * Math.PI * k) / n));
  for (let len = 2; len <= n; len <<= 1)
    for (let k = 0; k < len / 2; k++) {
      const c = cos[(k * n) / len]!,
        s = sin[(k * n) / len]!;
      for (let i = k; i < n; i += len)
        for (let a = i * step, b = a + (len / 2) * step, end = a + lines * next; a < end; a += next, b += next) {
          const x = re[b]! * c - im[b]! * s,
            y = re[b]! * s + im[b]! * c;
          re[b] = re[a]! - x;
          im[b] = im[a]! - y;
          re[a]! += x;
          im[a]! += y;
        }
    }
}

/** What the filters are at every frequency of a grid, and what they leave of an even image: the same for every frame. */
const known = new Map<string, { gain: Float64Array; weight?: Float64Array }>();
/** A square image through a filter of the spatial frequency (cycles per degree); what is past the edge has no weight. */
function filter(images: Float64Array[], n: number, response: (rho: number) => number, pixel = PIXEL) {
  const M = 2 ** Math.ceil(Math.log2(2 * n)),
    key = [response.name, n, pixel].join();
  let of = known.get(key);
  if (!of) {
    const gain = new Float64Array(M * M);
    for (let y = 0; y < M; y++)
      for (let x = 0; x < M; x++)
        gain[y * M + x] = response(Math.hypot(Math.min(x, M - x), Math.min(y, M - y)) / (M * pixel)) / (M * M);
    known.set(key, (of = { gain }));
    of.weight = run(new Float64Array(n * n).fill(1))[0];
  }
  /** Two images at once, the real and the imaginary part of one: the filter is real and even, and keeps them apart. */
  function run(one: Float64Array, other?: Float64Array) {
    const re = new Float64Array(M * M),
      im = new Float64Array(M * M),
      { gain } = of!;
    for (let y = 0; y < n; y++) {
      re.set(one.subarray(y * n, y * n + n), y * M);
      if (other) im.set(other.subarray(y * n, y * n + n), y * M);
    }
    // The rows past the image are empty before, and nothing is read from them after.
    for (let y = 0; y < n; y++) fft(re.subarray(y * M, y * M + M), im.subarray(y * M, y * M + M), M, 1, 1, 1, -1);
    fft(re, im, M, M, M, 1, -1);
    for (let i = 0; i < gain.length; i++) {
      re[i]! *= gain[i]!;
      im[i]! *= gain[i]!;
    }
    fft(re, im, M, M, M, 1, 1);
    for (let y = 0; y < n; y++) fft(re.subarray(y * M, y * M + M), im.subarray(y * M, y * M + M), M, 1, 1, 1, 1);
    return (other ? [re, im] : [re]).map((part) => {
      const image = new Float64Array(n * n);
      for (let y = 0; y < n; y++) image.set(part.subarray(y * M, y * M + n), y * n);
      return image;
    });
  }
  const { weight } = of;
  const seen: Float64Array[] = [];
  for (let i = 0; i < images.length; i += 2) seen.push(...run(images[i]!, images[i + 1]));
  for (const image of seen) for (let i = 0; i < image.length; i++) image[i]! /= weight![i]!;
  return seen;
}

type Field = readonly [Float64Array, Float64Array, Float64Array, Float64Array?];
/** The light that every place of the retina adapts to, in the channels given (XYZ, V′). `pixel` is its side in degrees, a CSS pixel's unless given. */
export function placesLight(light: readonly Float64Array[], n: number, pixel = PIXEL) {
  const logs = filter([...light], n, otf, pixel).map((image) => image.map((v) => Math.log(Math.max(v, 1e-6))));
  return filter(logs, n, pooling, pixel).map((image) => image.map(Math.exp));
}
/** The light XYZ the eye adapts to, with the gaze on each place in proportion to the luminance there. */
export function adaptingLight(xyz: Field, n: number) {
  const pooled = placesLight(xyz.slice(0, 3) as Float64Array[], n);
  const sum = pooled[1]!.reduce((s, v) => s + v, 0);
  return pooled.map((image) => image.reduce((s, v, i) => s + v * pooled[1]![i]!, 0) / sum) as [number, number, number];
}

const CAT02 = [
  [0.7328, 0.4296, -0.1624],
  [-0.7036, 1.6975, 0.0061],
  [0.003, 0.0136, 0.9834],
] as const;
export const cat02 = (v: readonly number[]) => CAT02.map((row) => row[0] * v[0]! + row[1] * v[1]! + row[2] * v[2]!);

const CAT02_INVERSE = [
  [1.096124, -0.278869, 0.182745],
  [0.454369, 0.473533, 0.072098],
  [-0.009628, -0.005698, 1.015326],
] as const;
export const cat02Inverse = (v: readonly number[]) =>
  CAT02_INVERSE.map((row) => row[0] * v[0]! + row[1] * v[1]! + row[2] * v[2]!);

/** MES2 m and the mesopic luminance of a photopic and a scotopic luminance, by fixed point (CIE 191:2010). */
export function mesopic(p: number, s: number) {
  let m = 0.5,
    L = 0;
  for (let n = 0; n < 100; n++) {
    const k = ((1 - m) * 683) / 1700;
    L = (m * p + k * s) / (m + k);
    const next = Math.min(1, Math.max(0, 0.767 + 0.3334 * Math.log10(L)));
    if (next === m) break; // so would be all that follow
    m = next;
  }
  return [m, L] as const;
}

/** The parts of chromatic adaptation and the half-lives of two of them, s: Rinner & Gegenfurtner (2000). */
export const PARTS = { atOnce: 0.6, fast: 0.2, slow: 0.2, fastHalf: 0.067, slowHalf: 19.6 };

/** CAT02 gains of an eye adapted in full to a light (CIE 159:2004), with the cones' share of common.wgsl; m is MES2's, or 1. */
export function gains(
  light: readonly number[],
  luminance: number,
  m: number,
  coneHalf: readonly [number, number] = [0.01, 0.1],
) {
  const white = light.map((v) => v / light[1]!),
    d = white[0]! + 15 + 3 * white[2]!;
  const u = (4 * white[0]!) / d - 0.19783,
    v = 9 / d - 0.46833,
    along = (u * 0.72046 + v * 0.69346) / Math.max(Math.hypot(u, v), 1e-6);
  const warm = (1 + along) ** 2 / 4,
    half = coneHalf[1] ** (1 - warm) * coneHalf[0] ** warm;
  const cones = 1 - (1 - m) * (1 - luminance / (luminance + half));
  const degree = (1 - Math.exp((-luminance / 5 - 42) / 92) / 3.6) * cones,
    seen = cat02(white);
  return cat02([0.95047, 1, 1.08883]).map((w, c) => (degree * w) / seen[c]! + 1 - degree);
}

/** What of the naked eye's surroundings is still there: their share, the XYZ they send, their photopic and scotopic luminance. */
export interface Around {
  share: number;
  xyz: readonly number[];
  photopic: number;
  scotopic: number;
}
/**
 * The CAT02 gains of every place once the eye has settled (white.wgsl): 0.2 from the light of the place, 0.2 from the light
 * the gaze rests on, 0.6 from the surroundings of the naked eye as far as they are still seen.
 */
export function placesGains(
  light: readonly [Float64Array, Float64Array, Float64Array, Float64Array],
  n: number,
  around: Around,
  rods = true,
  pixel = PIXEL,
) {
  const [X, Y, Z, V] = placesLight(light, n, pixel) as [Float64Array, Float64Array, Float64Array, Float64Array];
  const s = around.share,
    count = n * n;
  const state = (xyz: readonly number[], photopic: number, scotopic: number) => {
    const seen = photopic ** (1 - s) * around.photopic ** s,
      dim = scotopic ** (1 - s) * around.scotopic ** s;
    return gains(
      xyz.map((v, c) => v * (1 - s) + around.xyz[c]! * s),
      seen,
      rods ? mesopic(seen, dim)[0] : 1,
    );
  };
  const own = Array.from({ length: count }, (_, i) => state([X[i]!, Y[i]!, Z[i]!], Y[i]!, V[i]!));
  const toSky = gains(around.xyz, around.photopic, rods ? mesopic(around.photopic, around.scotopic)[0] : 1);
  const sumY = Y.reduce((a, v) => a + v, 0),
    sumV = V.reduce((a, v) => a + v, 0);
  const gaze = [X, Y, Z].map((image) => image.reduce((a, v, i) => a + v * Y[i]!, 0) / sumY);
  const memory = state(gaze, gaze[1]!, V.reduce((a, v) => a + v * v, 0) / sumV);
  const all = own.map((g) =>
    g.map((v, c) => PARTS.atOnce * (1 - s + toSky[c]! * s) + PARTS.fast * v + PARTS.slow * memory[c]!),
  );
  return { gains: all, memory, luminance: Y };
}
