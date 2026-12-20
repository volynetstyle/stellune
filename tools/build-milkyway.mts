// ESA Gaia EDR3 "colour of the sky" map → public/data/milkyway.avif: the unresolved light of the Galaxy, calibrated
// to surface brightness, with the resolved stars removed (the point-source renderer draws those from HYG).
//
//   node --experimental-strip-types tools/build-milkyway.mts --gaia <Gaia_EDR3_flux_cartesian_4k.png>
// The PNG, checked by digest: pnpm data:sources (tools/fetch-sources.mts) → .cache/sources.
//
// Source: ESA/Gaia/DPAC, CC BY-SA 3.0 IGO, https://sci.esa.int/s/A0exvRA (4000 × 2000, galactic plate carrée,
// l = 0 at the centre and increasing to the left).
//
// Calibration. The published map is log-stretched. Its median code by galactic latitude follows
// S10(V) = 40 · 10^((v − 5) / 129) against the integrated starlight of Leinert et al. (1998, A&AS 127, 1) and
// Roach & Gordon (1973): ~400 S10 on the plane, ~40 at the pole; the same fit gives 91 at |b| ≈ 30° (literature ~90)
// and 58 at |b| ≈ 50° (~55). 1 S10 is one V = 10 star per square degree, 1.192e-11 W m⁻² sr⁻¹ nm⁻¹ at 550 nm.
// Resolved stars are removed with a 7 × 7 median test; the stars that remain in the map but are also drawn as points
// (V ≲ 12) are discounted by the factor RESOLVED_FRACTION.
//
// Output: 4096 × 2048 AVIF, 8-bit 4:4:4 (tools/avif.mts). R = log-encoded V surface brightness,
// S10 = 10^(1 + 2.7·R/255); G = colour temperature, T = 2500 + 9500·G/255; B, A unused (255).
// The map is noisy at the pixel scale (lossless it is ~10 MB), so it is stored lossy. Against the pixels before
// encoding, quality 68 leaves an RMS error of 4.25 codes in R (max 36) and 3.92 in G (max 34), 5.7 % RMS in S10 at
// mip 1, in 1.52 MB; the WebP it replaces (q 92, 4:2:0, 2.54 MB) left 6.43 (max 67), 4.18 (max 41) and 6.2 %.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
import { toAvif } from './avif.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const path = process.argv[process.argv.indexOf('--gaia') + 1];
if (!path || !process.argv.includes('--gaia')) throw new Error('Usage: build-milkyway.mts --gaia <png>');
// The 17.3 MB PNG behind "Download" on that page (https://sci.esa.int/s/AGvg9O8).
const EXPECTED = '68fef2ee355015f84a43105bbf296f5a8d8b38d2fe8fe1a068ba1402e9ce5550';
const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
if (digest !== EXPECTED) throw new Error(`Unexpected source digest ${digest}`);

const RESOLVED_FRACTION = 0.25; // share of the remaining map light in stars the point renderer also draws
const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
const W = info.width,
  H = info.height,
  N = W * H;
const toS10 = (code: number) => 40 * 10 ** ((code - 5) / 129);

// Per-channel linearization through the same stretch; luminance from the linear channels.
const r = new Float32Array(N),
  g = new Float32Array(N),
  b = new Float32Array(N),
  lum = new Float32Array(N);
for (let i = 0; i < N; i++) {
  r[i] = toS10(data[3 * i]!);
  g[i] = toS10(data[3 * i + 1]!);
  b[i] = toS10(data[3 * i + 2]!);
  lum[i] = 0.2126 * r[i]! + 0.7152 * g[i]! + 0.0722 * b[i]!;
}

// Star removal: a pixel well above the median of its 7 × 7 neighbourhood is a resolved star; take the median.
const clean = new Float32Array(lum),
  window: number[] = [];
let removed = 0;
for (let y = 3; y < H - 3; y++)
  for (let x = 0; x < W; x++) {
    const v = lum[y * W + x]!;
    // quick reject against the 4-neighbourhood mean
    const n4 =
      (lum[y * W + ((x + 1) % W)]! + lum[y * W + ((x + W - 1) % W)]! + lum[(y + 1) * W + x]! + lum[(y - 1) * W + x]!) /
      4;
    if (v < n4 * 1.15) continue;
    window.length = 0;
    for (let dy = -3; dy <= 3; dy++)
      for (let dx = -3; dx <= 3; dx++) window.push(lum[(y + dy) * W + ((x + dx + W) % W)]!);
    window.sort((a, c) => a - c);
    const median = window[24]!,
      mad = Math.abs(window[36]! - window[12]!) / 1.35;
    if (v > median * 1.3 && v - median > 3 * mad) {
      clean[y * W + x] = median;
      removed++;
    }
  }

// Colour temperature from the B/R ratio of the linear channels, anchored at the median integrated starlight
// colour (B−V ≈ 0.85, about 4800 K). Bounded to 2500–12000 K.
const ratios = Array.from({ length: 200000 }, (_, k) => {
  const i = Math.floor((k / 200000) * N);
  return b[i]! / Math.max(r[i]!, 1e-6);
}).sort((a, c) => a - c);
const medianRatio = ratios[100000]!;
const out = Buffer.alloc(N * 4);
for (let i = 0; i < N; i++) {
  const s10 = clean[i]! * (1 - RESOLVED_FRACTION);
  const code = Math.round((255 * (Math.log10(Math.max(s10, 10)) - 1)) / 2.7);
  const t = Math.min(12000, Math.max(2500, 4800 * (b[i]! / Math.max(r[i]!, 1e-6) / medianRatio) ** 0.9));
  out[4 * i] = Math.min(255, code);
  out[4 * i + 1] = Math.round(((t - 2500) / 9500) * 255);
  out[4 * i + 2] = 255;
  out[4 * i + 3] = 255;
}
const map = await sharp(out, { raw: { width: W, height: H, channels: 4 } })
  .resize(4096, 2048, { kernel: 'lanczos3' })
  .raw()
  .toBuffer();
writeFileSync(`${root}public/data/milkyway.avif`, await toAvif(map, 4096, 2048, { quality: 68 }));
console.log(`milkyway: removed ${removed} star pixels (${((100 * removed) / N).toFixed(2)} %), wrote 4096 × 2048`);
