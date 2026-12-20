// The files the app loads for one landscape (src/render/landscape.ts): public/data/landscapes/<id>.avif + <id>.json.
//
// <id>.avif: sRGB albedo with α coverage, 8-bit 4:4:4, the α plane lossless (tools/avif.mts). Columns run 0 → 360° of azimuth from `north` toward the east; rows run from
// `top` elevation down to the nadir, equal-angle (W/2 rows would span the whole sphere). The band is a whole number of
// 256 rows, so every mip down to 64 rows is a whole number of 4 × 4 blocks.
// <id>.json: that geometry, the horizon (highest covered elevation per azimuth bin), the albedo median and the
// provenance.
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { toAvif } from '../avif.mts';

/** A landscape as its builder found it: the rows of the full sphere from `firstRow` to the nadir. */
export interface Band {
  /** Columns; the full sphere is W × W/2. */
  W: number;
  firstRow: number;
  /** Azimuth of the left edge of column 0, degrees from true north toward east. */
  north: number;
  /** Linear albedo, RGB per pixel; NaN where the colour is unknown (taken from the nearest covered pixels). */
  albedo: Float32Array;
  coverage: Float32Array;
  [extra: string]: unknown;
}

/**
 * Per bin of the columns, the elevation (degrees) below which every pixel is wholly covered, rounded down. `cover` is the
 * stored α, with `rows` rows from `top` degrees to the nadir. The app makes no sky behind it (src/render/sky.ts).
 */
export function opaqueBelow(cover: ArrayLike<number>, W: number, rows: number, top: number, bins = 512) {
  const perBin = W / bins,
    step = (top + 90) / rows;
  return Array.from({ length: bins }, (_, b) => {
    let y = rows - 1;
    const open = (row: number) => {
      for (let x = b * perBin; x < (b + 1) * perBin; x++) if (cover[row * W + x] !== 255) return true;
      return false;
    };
    while (y >= 0 && !open(y)) y--;
    return Math.floor((top - (y + 1) * step) * 1000) / 1000;
  });
}

const median = (v: number[]) => {
  v.sort((a, b) => a - b);
  return v[v.length >> 1] ?? NaN;
};

/** `quality`: the AVIF colour quality (tools/avif.mts); the α plane is always lossless. */
export async function writeLandscape(
  dir: string,
  id: string,
  band: Band,
  meta: Record<string, unknown>,
  quality: number,
  debug?: string,
) {
  const { W, firstRow } = band,
    H = W / 2,
    have = H - firstRow;
  if (W % 512) throw new Error('The width must be a multiple of 512');

  // The horizon: the top edge of the highest covered pixel of each column.
  const columnTop = new Float32Array(W).fill(-90);
  for (let x = 0; x < W; x++)
    for (let y = 0; y < have; y++)
      if (band.coverage[y * W + x]! > 0) {
        columnTop[x] = 90 - ((firstRow + y) * 180) / H;
        break;
      }
  let maxTop = -90,
    minTop = 90;
  for (const t of columnTop) {
    maxTop = Math.max(maxTop, t);
    minTop = Math.min(minTop, t);
  }

  // The band: from just above the highest horizon to the nadir.
  const needed = Math.floor(((90 - Math.min(90, maxTop + 0.2)) / 180) * H);
  const rows = Math.min(H, Math.ceil((H - needed) / 256) * 256);
  const startRow = H - rows;
  const albedo = new Float32Array(W * rows * 3).fill(NaN);
  const coverage = new Float32Array(W * rows);
  for (let y = 0; y < rows; y++) {
    const src = startRow + y - firstRow;
    if (src < 0) continue;
    coverage.set(band.coverage.subarray(src * W, (src + 1) * W), y * W);
    albedo.set(band.albedo.subarray(src * W * 3, (src + 1) * W * 3), y * W * 3);
  }

  const luminance = (o: number) => 0.2126 * albedo[o * 3]! + 0.7152 * albedo[o * 3 + 1]! + 0.0722 * albedo[o * 3 + 2]!;
  const albedos: number[] = [];
  for (let y = 0; y < rows; y += 8)
    for (let x = 0; x < W; x += 8) {
      const o = y * W + x;
      if (coverage[o]! >= 0.99 && Number.isFinite(albedo[o * 3])) albedos.push(Math.min(1, luminance(o)));
    }
  const albedoMedian = median(albedos);
  console.log(
    `${id}: horizon ${minTop.toFixed(2)}° … ${maxTop.toFixed(2)}°; albedo median ${albedoMedian.toFixed(3)}, ` +
      `5 % ${albedos[Math.floor(albedos.length * 0.05)]!.toFixed(3)}, 95 % ${albedos[Math.floor(albedos.length * 0.95)]!.toFixed(3)}`,
  );

  // Colour under partial and zero coverage comes from the nearest fully covered pixels (breadth-first, each pixel
  // takes the colour of the pixel that reached it), so that blocks and mip levels at the horizon do not mix the
  // sky's colour into the ground.
  {
    const known = new Uint8Array(W * rows),
      queue = new Int32Array(W * rows);
    let head = 0,
      tail = 0;
    for (let o = 0; o < W * rows; o++)
      if (coverage[o]! >= 0.99 && Number.isFinite(albedo[o * 3])) {
        known[o] = 1;
        queue[tail++] = o;
      }
    while (head < tail) {
      const o = queue[head++]!,
        y = Math.floor(o / W),
        x = o - y * W;
      for (const j of [
        y * W + ((x + 1) % W),
        y * W + ((x + W - 1) % W),
        y > 0 ? o - W : -1,
        y < rows - 1 ? o + W : -1,
      ]) {
        if (j < 0 || known[j]) continue;
        known[j] = 1;
        albedo[j * 3] = albedo[o * 3]!;
        albedo[j * 3 + 1] = albedo[o * 3 + 1]!;
        albedo[j * 3 + 2] = albedo[o * 3 + 2]!;
        queue[tail++] = j;
      }
    }
  }
  const toSrgb = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  const out = Buffer.alloc(W * rows * 4);
  for (let o = 0; o < W * rows; o++) {
    for (let c = 0; c < 3; c++) out[o * 4 + c] = toSrgb(Math.min(1, Math.max(0, albedo[o * 3 + c]! || 0)));
    out[o * 4 + 3] = Math.round(255 * coverage[o]!);
  }

  // Horizon per azimuth bin: the highest column top in the bin.
  const bins = Math.min(4096, W / 2),
    perBin = W / bins;
  const horizon: number[] = [];
  for (let b = 0; b < bins; b++) {
    let h = -90;
    for (let j = b * perBin; j < (b + 1) * perBin; j++) h = Math.max(h, columnTop[j]!);
    horizon.push(Math.round(h * 1000) / 1000);
  }

  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/${id}.avif`, await toAvif(out, W, rows, { quality, qualityAlpha: 100 }));
  const top = 90 - (startRow * 180) / H;
  const json = {
    id,
    ...meta,
    width: W,
    height: rows,
    /** Elevation of the top edge of row 0, degrees; rows are equal-angle down to the nadir. */
    top,
    /** Azimuth of the left edge of column 0, degrees from true north toward east. */
    north: Math.round(band.north * 1e4) / 1e4,
    albedoMedian: Math.round(albedoMedian * 1e3) / 1e3,
    /** Highest covered elevation per azimuth bin (degrees), bins of 360/length degrees from north toward east. */
    horizon,
    /** The elevation (degrees) below which all is covered, per bin of 360/length degrees from `north`. */
    opaque: opaqueBelow(
      out.filter((_, i) => i % 4 === 3),
      W,
      rows,
      top,
    ),
  };
  writeFileSync(`${dir}/${id}.json`, JSON.stringify(json) + '\n');
  console.log(`${id}: ${W} × ${rows} from ${json.top.toFixed(3)}° to the nadir`);

  if (debug) {
    mkdirSync(debug, { recursive: true });
    const w = 2048,
      h = Math.round((rows * w) / W);
    await sharp(out, { raw: { width: W, height: rows, channels: 4 } })
      .resize(w, h)
      .png()
      .toFile(`${debug}/${id}.png`);
    const a = Buffer.alloc(W * rows);
    for (let o = 0; o < W * rows; o++) a[o] = out[o * 4 + 3]!;
    await sharp(a, { raw: { width: W, height: rows, channels: 1 } })
      .resize(w, h)
      .png()
      .toFile(`${debug}/${id}-coverage.png`);
  }
  return json;
}
