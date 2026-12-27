// The ground of a photograph lowered so that its broad skyline lies on the horizon. Hills round the camera hide the
// lowest and most interesting degrees of the sky, up to 22° of them, and the ground is only a likeness of a region
// (src/app/places/landscapes.ts), not the observer's own. So each azimuth is lowered by the height of the land there, smoothed:
// slopes go, and what stands on them (trees, houses, the tops of hills) keeps its shape. Above the horizon a column
// moves as a whole; below it the shift fades out toward the nadir.
import type { Band } from './output.mts';

/** From and to, true azimuths in degrees, to the east. */
export type Sector = readonly [from: number, to: number];

const BINS = 1024,
  PER_DEGREE = BINS / 360;
/** The skyline's median over this many degrees to each side, then a Gaussian of this width. */
const HALF = 20,
  SIGMA = 8;
/** The shift is gone at this depth, degrees. */
const FADE = 70;

const at = <T,>(v: ArrayLike<T>, i: number) => v[((i % v.length) + v.length) % v.length]!;
const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;

function blur(v: number[], degrees: number) {
  const s = degrees * PER_DEGREE,
    reach = Math.round(3 * s);
  const weights = Array.from({ length: 2 * reach + 1 }, (_, k) => Math.exp(-0.5 * ((k - reach) / s) ** 2)),
    whole = weights.reduce((a, b) => a + b);
  return v.map((_, i) => weights.reduce((sum, w, k) => sum + w * at(v, i + k - reach), 0) / whole);
}

/**
 * Degrees to lower each of BINS azimuths by. `skyline`: the elevation of the land's top per azimuth, any number of
 * them, from north toward east. `apart`: sectors where trees or houses hide the land; it runs straight behind them.
 */
export function lowering(skyline: ArrayLike<number>, apart: readonly Sector[] = []): number[] {
  const inside = (i: number) => {
    const a = (i + 0.5) / PER_DEGREE;
    return apart.some(([from, to]) => (from < to ? a >= from && a < to : a >= from || a < to));
  };
  const perBin = skyline.length / BINS;
  const top = Array.from({ length: BINS }, (_, b) => {
    let h = -90;
    for (let i = Math.floor(b * perBin); i < (b + 1) * perBin; i++) h = Math.max(h, skyline[i]!);
    return h;
  });
  const free = top.map((_, i) => !inside(i));
  if (!free.includes(true)) throw new Error('No land in sight');
  /** The land beside a sector: how far it is, and its median over 8°. */
  const beside = (i: number, step: 1 | -1) => {
    let k = i;
    while (!at(free, k)) k += step;
    const near = Array.from({ length: Math.round(8 * PER_DEGREE) }, (_, q) => k + step * q).filter((j) => at(free, j));
    return [Math.abs(k - i), median(near.map((j) => at(top, j)))] as const;
  };
  const land = top.map((h, i) => {
    if (free[i]) return h;
    const [west, a] = beside(i, -1),
      [east, b] = beside(i, 1);
    return (a * east + b * west) / (west + east);
  });

  const half = Math.round(HALF * PER_DEGREE);
  let down = blur(
    land.map((_, i) => median(Array.from({ length: 2 * half + 1 }, (_, k) => at(land, i + k - half)))),
    SIGMA,
  );
  // Nowhere much below the horizon: there is no ground to show there.
  const reach = Math.round(4 * PER_DEGREE);
  for (let pass = 0; pass < 40; pass++) {
    const over = down.map((d, i) => Math.max(0, d - land[i]!));
    down = blur(
      down.map(
        (d, i) => d - 0.5 * Math.max(...Array.from({ length: 2 * reach + 1 }, (_, k) => at(over, i + k - reach))),
      ),
      3,
    );
  }
  return down.map((d) => Math.max(0, d));
}

/** The elevation in the photograph of what is shown at `elevation`, where the ground is lowered by `down`; degrees. */
export function photographed(elevation: number, down: number) {
  if (elevation >= 0) return elevation + down;
  const t = Math.max(0, 1 + elevation / FADE);
  return elevation + down * t * t * (3 - 2 * t);
}

/** The band with its land on the horizon, and the least and the most it was lowered by, degrees. */
export function level(band: Band, apart?: readonly Sector[]): { band: Band; least: number; most: number } {
  const { W, firstRow, north, albedo, coverage } = band,
    H = W / 2,
    rows = H - firstRow,
    step = 180 / H;
  const azimuth = (x: number) => (((north + ((x + 0.5) * 360) / W) % 360) + 360) % 360;
  const skyline = new Float32Array(W).fill(-90);
  for (let x = 0; x < W; x++) {
    const from = Math.floor((azimuth(x) / 360) * W);
    for (let y = 0; y < rows; y++)
      if (coverage[y * W + x]! > 0.5) {
        skyline[from] = 90 - (firstRow + y) * step;
        break;
      }
  }
  const down = lowering(skyline, apart);

  const out = { albedo: new Float32Array(albedo.length), coverage: new Float32Array(coverage.length) };
  for (let x = 0; x < W; x++) {
    const b = azimuth(x) * PER_DEGREE - 0.5,
      b0 = Math.floor(b),
      d = at(down, b0) * (1 - b + b0) + at(down, b0 + 1) * (b - b0);
    for (let y = 0; y < rows; y++) {
      const e = photographed(90 - (firstRow + y + 0.5) * step, d);
      const r = Math.min(rows - 1, (90 - e) / step - 0.5 - firstRow),
        o = y * W + x;
      if (r < 0) {
        // Above the photograph's band there is only sky.
        out.albedo.fill(NaN, o * 3, o * 3 + 3);
        continue;
      }
      const r0 = Math.floor(r),
        f = r - r0,
        p = r0 * W + x,
        q = Math.min(rows - 1, r0 + 1) * W + x;
      out.coverage[o] = coverage[p]! * (1 - f) + coverage[q]! * f;
      for (let c = 0; c < 3; c++)
        out.albedo[o * 3 + c] = f ? albedo[p * 3 + c]! * (1 - f) + albedo[q * 3 + c]! * f : albedo[p * 3 + c]!;
    }
  }
  return { band: { ...band, ...out }, least: Math.min(...down), most: Math.max(...down) };
}
