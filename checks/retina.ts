// The eye in front of the screen in Float64: the published model that meter.wgsl and adapt.wgsl approximate, on every
// pixel, with the whole transfer function of the optics in place of Gaussians on three grids.
// Vangorp et al. (2015), model 7, as its authors run it in HDR-VDP-3 (hdrvdp_mtf.m, hdrvdp_local_adapt.m).

/** Degrees of a CSS pixel at W3C's reference distance. */
export const PIXEL = 2 * Math.atan(0.5 / (96 * 28)) * 180 / Math.PI;
const A = [0.99727370023777070 * 0.426, 0.99727370023777070 * 0.574,
  (1 - 0.99727370023777070) * 0.061466549455263, (1 - 0.99727370023777070) * (1 - 0.061466549455263)];
const B = [0.028, 0.37, 37, 360];
const otf = (rho: number) => A.reduce((s, a, i) => s + a * Math.exp(-B[i]! * rho), 0);
const SIGMA = 10 ** -0.781367;

/** In-place radix-2 transform of `count` interleaved lines. */
function fft(re: Float64Array, im: Float64Array, n: number, step: number, start: number, sign: number) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const a = start + i * step, b = start + j * step;
      [re[a], re[b]] = [re[b]!, re[a]!];
      [im[a], im[b]] = [im[b]!, im[a]!];
    }
  }
  for (let len = 2; len <= n; len <<= 1) for (let k = 0; k < len / 2; k++) {
    const c = Math.cos(sign * 2 * Math.PI * k / len), s = Math.sin(sign * 2 * Math.PI * k / len);
    for (let i = k; i < n; i += len) {
      const a = start + i * step, b = a + len / 2 * step;
      const x = re[b]! * c - im[b]! * s, y = re[b]! * s + im[b]! * c;
      re[b] = re[a]! - x, im[b] = im[a]! - y;
      re[a] = re[a]! + x, im[a] = im[a]! + y;
    }
  }
}

/** A square image through a filter of the spatial frequency (cycles per degree); what is past the edge has no weight. */
function filter(images: Float64Array[], n: number, response: (rho: number) => number) {
  const M = 2 ** Math.ceil(Math.log2(2 * n));
  const run = (image: Float64Array) => {
    const re = new Float64Array(M * M), im = new Float64Array(M * M);
    for (let y = 0; y < n; y++) re.set(image.subarray(y * n, y * n + n), y * M);
    for (let i = 0; i < M; i++) fft(re, im, M, 1, i * M, -1);
    for (let i = 0; i < M; i++) fft(re, im, M, M, i, -1);
    for (let y = 0; y < M; y++) for (let x = 0; x < M; x++) {
      const k = response(Math.hypot(Math.min(x, M - x), Math.min(y, M - y)) / (M * PIXEL)) / (M * M);
      re[y * M + x]! *= k, im[y * M + x]! *= k;
    }
    for (let i = 0; i < M; i++) fft(re, im, M, 1, i * M, 1);
    for (let i = 0; i < M; i++) fft(re, im, M, M, i, 1);
    return Float64Array.from({ length: n * n }, (_, i) => re[Math.floor(i / n) * M + i % n]!);
  };
  const weight = run(new Float64Array(n * n).fill(1));
  return images.map(image => run(image).map((v, i) => v / weight[i]!));
}

type Field = readonly [Float64Array, Float64Array, Float64Array, Float64Array?];
/** The light that every place of the retina adapts to, in the channels given (XYZ, V′). One pixel is one CSS pixel. */
export function placesLight(light: readonly Float64Array[], n: number) {
  const logs = filter([...light], n, otf).map(image => image.map(v => Math.log(Math.max(v, 1e-6))));
  return filter(logs, n, rho => Math.exp(-2 * (Math.PI * SIGMA * rho) ** 2)).map(image => image.map(Math.exp));
}
/** The light XYZ the eye adapts to, with the gaze on each place in proportion to the luminance there. */
export function adaptingLight(xyz: Field, n: number) {
  const pooled = placesLight(xyz.slice(0, 3) as Float64Array[], n);
  const sum = pooled[1]!.reduce((s, v) => s + v, 0);
  return pooled.map(image => image.reduce((s, v, i) => s + v * pooled[1]![i]!, 0) / sum) as [number, number, number];
}

const CAT02 = [[0.7328, 0.4296, -0.1624], [-0.7036, 1.6975, 0.0061], [0.003, 0.0136, 0.9834]] as const;
export const cat02 = (v: readonly number[]) => CAT02.map(row => row[0] * v[0]! + row[1] * v[1]! + row[2] * v[2]!);

/** MES2 m and the mesopic luminance of a photopic and a scotopic luminance, by fixed point (CIE 191:2010). */
export function mesopic(p: number, s: number) {
  let m = .5, L = 0;
  for (let n = 0; n < 100; n++) {
    const k = (1 - m) * 683 / 1700;
    L = (m * p + k * s) / (m + k);
    m = Math.min(1, Math.max(0, .767 + .3334 * Math.log10(L)));
  }
  return [m, L] as const;
}

/** The parts of chromatic adaptation and the half-lives of two of them, s: Rinner & Gegenfurtner (2000). */
export const PARTS = { atOnce: 0.6, fast: 0.2, slow: 0.2, fastHalf: 0.067, slowHalf: 19.6 };

/** CAT02 gains of an eye adapted in full to a light (CIE 159:2004), with the cones' share of common.wgsl; m is MES2's, or 1. */
export function gains(light: readonly number[], luminance: number, m: number, coneHalf: readonly [number, number] = [0.01, 0.1]) {
  const white = light.map(v => v / light[1]!), d = white[0]! + 15 + 3 * white[2]!;
  const u = 4 * white[0]! / d - 0.19783, v = 9 / d - 0.46833, along = (u * 0.72046 + v * 0.69346) / Math.max(Math.hypot(u, v), 1e-6);
  const warm = (1 + along) ** 2 / 4, half = coneHalf[1] ** (1 - warm) * coneHalf[0] ** warm;
  const cones = 1 - (1 - m) * (1 - luminance / (luminance + half));
  const degree = (1 - Math.exp((-luminance / 5 - 42) / 92) / 3.6) * cones, seen = cat02(white);
  return cat02([0.95047, 1, 1.08883]).map((w, c) => degree * w / seen[c]! + 1 - degree);
}

/** How much dimmer than a place another still counts in full around it: white.wgsl. */
const SURFACES = 30;
/** What of the naked eye's surroundings is still there: their share, the XYZ they send, their photopic and scotopic luminance. */
export interface Around { share: number; xyz: readonly number[]; photopic: number; scotopic: number }
/**
 * The CAT02 gains of every place once the eye has settled (white.wgsl): 0.2 from the light of the place, 0.2 from the light
 * the gaze rests on, 0.6 from what surrounds the place: every other in full down to 1/30 of its luminance, in proportion below.
 */
export function placesGains(light: readonly [Float64Array, Float64Array, Float64Array, Float64Array], n: number, around: Around, rods = true) {
  const [X, Y, Z, V] = placesLight(light, n) as [Float64Array, Float64Array, Float64Array, Float64Array];
  const s = around.share, count = n * n;
  const state = (xyz: readonly number[], photopic: number, scotopic: number) => {
    const seen = photopic ** (1 - s) * around.photopic ** s, dim = scotopic ** (1 - s) * around.scotopic ** s;
    return gains(xyz.map((v, c) => v * (1 - s) + around.xyz[c]! * s), seen, rods ? mesopic(seen, dim)[0] : 1);
  };
  const own = Array.from({ length: count }, (_, i) => state([X[i]!, Y[i]!, Z[i]!], Y[i]!, V[i]!));
  const toSky = gains(around.xyz, around.photopic, rods ? mesopic(around.photopic, around.scotopic)[0] : 1);
  const sumY = Y.reduce((a, v) => a + v, 0), sumV = V.reduce((a, v) => a + v, 0);
  const gaze = [X, Y, Z].map(image => image.reduce((a, v, i) => a + v * Y[i]!, 0) / sumY);
  const memory = state(gaze, gaze[1]!, V.reduce((a, v) => a + v * v, 0) / sumV);
  // Σ (g − 1) min(1, 30 Y / Y(x)) over all places, from sums in the order of luminance.
  const order = Uint32Array.from({ length: count }, (_, i) => i).sort((a, b) => Y[a]! - Y[b]!);
  const total = [0, 1, 2].map(c => own.reduce((a, g) => a + g[c]! - 1, 0)), below = [0, 0, 0], dimmer = [0, 0, 0];
  const all = Array.from({ length: count }, () => [0, 0, 0]);
  let next = 0;
  for (const i of order) for (let c = 0; c < 3; c++) {
    const full = Y[i]! / SURFACES;
    if (c === 0) for (; Y[order[next]!]! < full; next++) for (let k = 0; k < 3; k++) {
      below[k]! += own[order[next]!]![k]! - 1;
      dimmer[k]! += (own[order[next]!]![k]! - 1) * Y[order[next]!]!;
    }
    const surround = 1 + (total[c]! - below[c]! + dimmer[c]! / full) / count;
    all[i]![c] = PARTS.atOnce * (surround * (1 - s) + toSky[c]! * s) + PARTS.fast * own[i]![c]! + PARTS.slow * memory[c]!;
  }
  return { gains: all, own, memory, luminance: Y };
}
