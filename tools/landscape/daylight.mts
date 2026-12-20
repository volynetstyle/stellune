// A landscape photographed by day with the Sun in an unclipped sky (tools/build-landscape.mts).
//
// 1. Sky and ground. By day the ground may be as bright as another part of the sky (snow, haze), so no one level
//    parts them. The sky is what a flood from the zenith reaches without crossing an edge: a step down in luminance or
//    a step in colour against the sky it came through, the mean of its last pixels. Far hills in haze differ from the
//    sky by a few per cent, but within a few pixels, where a cloud fades over many: a sharp edge, its small gaps
//    closed, stops the flood as well. What the flood leaves and the ground does not touch is cloud. Near the outline coverage is the matte α = (S − L)/(S − G) between the local sky
//    level S and the local ground level G.
// 2. Albedo. As by night (hdr.mts): a = π·L/E, with E the irradiance on a horizontal surface from the photograph's
//    own upper hemisphere, the Sun included. Shadows, slopes turned to or from the Sun, and the haze before far hills
//    stay in it.
import sharp from 'sharp';
import type { Image } from './images.mts';
import type { Band } from './output.mts';

export interface Outline {
  /** The steps the flood stops at: the natural logarithm of luminance, down, and of the ratio of blue to red. */
  step: { luminance: number; colour: number };
  /** The same within 6 pixels of elevation, for the sharp edge of hills in haze. None where clouds have such edges. */
  edge?: { luminance: number; colour: number };
  /**
   * No sky below this elevation, degrees: one, or read off the photograph where the ground looks like the sky, as
   * [image azimuth, elevation] joined by lines around the circle.
   */
  floor: number | [azimuth: number, elevation: number][];
  /** Openings in foliage: enclosed pixels at least this part of the local sky level are sky. 0: none. */
  openings: number;
  /**
   * Twigs against a bright sky: ground of the sky's colour takes the matte this many pixels from the sky, not 3. The
   * sky seen through them is a part of each pixel, wider than an edge.
   */
  halo?: number;
}

const SKY = 1,
  GROUND = 2;

/** Labels of sky and ground, and the coverage by the ground. */
export function outline({ W, H, rgb }: Image, { step, edge, floor, openings, halo }: Outline) {
  const N = W * H;
  // The first row of each column with no sky.
  const floorRows = Int32Array.from({ length: W }, (_, x) => {
    const azimuth = ((x + 0.5) / W) * 360;
    let elevation = typeof floor === 'number' ? floor : NaN;
    if (typeof floor !== 'number') {
      const next = floor.findIndex(([a]) => a > azimuth),
        [a1, e1] = floor[next < 0 ? 0 : next]!,
        [a0, e0] = floor.at(next < 0 ? -1 : next - 1)!;
      const span = (a1 - a0 + 360) % 360 || 360;
      elevation = e0 + ((e1 - e0) * ((azimuth - a0 + 360) % 360)) / span;
    }
    return Math.ceil(((90 - elevation) / 180) * H);
  });
  const floorRow = floorRows.reduce((a, b) => Math.max(a, b));
  const below = (i: number) => i >= floorRow * W || Math.floor(i / W) >= floorRows[i % W]!;
  const logL = new Float32Array(N),
    hue = new Float32Array(N),
    L = new Float32Array(N);
  {
    // 3 × 3 box blur, wrapping in azimuth.
    const sum = [0, 0, 0];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        sum.fill(0);
        for (let dy = -1; dy <= 1; dy++) {
          const row = Math.min(H - 1, Math.max(0, y + dy)) * W;
          for (let dx = -1; dx <= 1; dx++) {
            const i = (row + ((x + dx + W) % W)) * 3;
            for (let c = 0; c < 3; c++) sum[c]! += rgb[i + c]!;
          }
        }
        const o = y * W + x;
        L[o] = (0.2126 * sum[0]! + 0.7152 * sum[1]! + 0.0722 * sum[2]!) / 9;
        logL[o] = Math.log(Math.max(L[o]!, 1e-9));
        hue[o] = Math.log(Math.max(sum[2]!, 1e-9) / Math.max(sum[0]!, 1e-9));
      }
  }

  // The sharp edge of the ground against the sky above it. The Sun's glow falls off as fast beside it: more is asked there.
  const REACH = 3,
    GAP = 4;
  const barrier = new Uint8Array(N);
  if (edge) {
    let sun = 0;
    for (let i = 0; i < N / 2; i++) if (L[i]! > L[sun]!) sun = i;
    const sunX = sun % W,
      sunY = Math.floor(sun / W),
      perPixel = 360 / W;
    for (let y = REACH; y < floorRow; y++) {
      const row = y * W,
        shrink = Math.cos((0.5 - (y + 0.5) / H) * Math.PI);
      let last = -W;
      for (let x = 0; x < W; x++) {
        const up = row - REACH * W + x,
          down = row + REACH * W + x;
        const dx = Math.min(Math.abs(x - sunX), W - Math.abs(x - sunX)) * shrink;
        const glow = 1.2 / Math.max(0.5, Math.hypot(dx, y - sunY) * perPixel);
        if (logL[up]! - logL[down]! > edge.luminance + glow || Math.abs(hue[up]! - hue[down]!) > edge.colour + glow) {
          if (x - last <= GAP) barrier.fill(1, row + last, row + x);
          barrier[row + x] = 1;
          last = x;
        }
      }
    }
  }

  const label = new Uint8Array(N),
    queue = new Int32Array(N),
    meanL = new Float32Array(N),
    meanHue = new Float32Array(N),
    inside = new Uint8Array(N);
  const MEMORY = 1 / 12;
  let head = 0,
    tail = 0;
  for (let x = 0; x < W; x++) {
    label[x] = SKY;
    meanL[x] = logL[x]!;
    meanHue[x] = hue[x]!;
    queue[tail++] = x;
  }
  const neighbours = (i: number, visit: (j: number) => void) => {
    const x = i % W;
    visit(x + 1 < W ? i + 1 : i + 1 - W);
    visit(x ? i - 1 : i - 1 + W);
    if (i >= W) visit(i - W);
    if (i + W < N) visit(i + W);
  };
  const spread = (depth: number) => {
    while (head < tail) {
      const i = queue[head++]!,
        l = meanL[i]!,
        h = meanHue[i]!;
      neighbours(i, (j) => {
        if (label[j] || below(j)) return;
        const deep = depth ? inside[i]! + 1 : 0;
        if (deep > depth || (!depth && barrier[j])) return;
        if (logL[j]! < l - step.luminance || Math.abs(hue[j]! - h) > step.colour) return;
        label[j] = SKY;
        inside[j] = deep;
        meanL[j] = l + (logL[j]! - l) * MEMORY;
        meanHue[j] = h + (hue[j]! - h) * MEMORY;
        queue[tail++] = j;
      });
    }
  };
  spread(0);
  // The barrier begins REACH pixels above the edge itself: from its rim up to the edge by the steps alone.
  head = tail = 0;
  for (let i = 0; i < floorRow * W; i++) if (label[i] && barrier[i + W]) queue[tail++] = i;
  spread(REACH);
  // The ground is what hangs together with the nadir; the rest is cloud.
  head = tail = 0;
  for (let x = 0; x < W; x++) {
    label[N - W + x] = GROUND;
    queue[tail++] = N - W + x;
  }
  while (head < tail)
    neighbours(queue[head++]!, (j) => {
      if (label[j]) return;
      label[j] = GROUND;
      queue[tail++] = j;
    });
  for (let i = 0; i < N; i++) label[i] ||= SKY;

  let sky = levels(L, label, SKY, W, H, 0.5);
  // Openings: bright pixels of the ground a few pixels from the sky or from another opening.
  let opened = 0;
  if (openings) {
    const FAR = 24;
    const far = new Uint8Array(N).fill(255);
    head = tail = 0;
    for (let i = 0; i < N; i++)
      if (label[i] === SKY) {
        far[i] = 0;
        let edge = false;
        neighbours(i, (j) => (edge ||= label[j] === GROUND));
        if (edge) queue[tail++] = i;
      }
    // A ring of pixels, each visited again when a nearer opening is found.
    let waiting = tail;
    while (waiting) {
      const i = queue[head]!;
      head = (head + 1) % N;
      waiting--;
      neighbours(i, (j) => {
        if (label[j] !== GROUND || below(j)) return;
        const open = L[j]! > openings * sky(j % W, Math.floor(j / W));
        const d = open ? 0 : far[i]! + 1;
        if (d >= far[j]! || d > FAR) return;
        far[j] = d;
        if (open) {
          label[j] = SKY;
          opened++;
        }
        queue[tail % N] = j;
        tail = (tail + 1) % N;
        waiting++;
      });
    }
    sky = levels(L, label, SKY, W, H, 0.5);
  }
  const ground = levels(L, label, GROUND, W, H, 0.5),
    skyHue = halo ? levels(hue, label, SKY, W, H, 0.5) : undefined;

  const coverage = new Float32Array(N);
  const near = (i: number, reach: number) => {
    const x = i % W,
      y = (i - x) / W;
    for (let dy = -reach; dy <= reach; dy++) {
      const row = y + dy;
      if (row < 0 || row >= H) continue;
      for (let dx = -reach; dx <= reach; dx++) if (label[row * W + ((x + dx + W) % W)] !== label[i]) return true;
    }
    return false;
  };
  let mixed = 0;
  for (let i = 0; i < N; i++) {
    const isGround = label[i] === GROUND;
    coverage[i] = isGround ? 1 : 0;
    if (below(i)) continue;
    const x = i % W,
      y = (i - x) / W;
    const reach = !isGround ? 1 : skyHue && Math.abs(hue[i]! - skyHue(x, y)) < step.colour ? halo! : 3;
    if (!near(i, reach)) continue;
    const s = sky(x, y),
      g = ground(x, y);
    if (s < 1.25 * g) continue; // too alike to tell a mixture
    coverage[i] = Math.min(1, Math.max(0, (s - L[i]!) / (s - g)));
    mixed++;
  }
  return { label, coverage, mixed, opened };
}

/** The level of one label around a pixel: quantiles of cells of 32 × 32 pixels, spread into the cells that have none. */
function levels(L: Float32Array, label: Uint8Array, mark: number, W: number, H: number, quantile: number) {
  const CELL = 32,
    GX = W / CELL,
    GY = H / CELL;
  const grid = new Float32Array(GX * GY).fill(NaN);
  for (let cy = 0; cy < GY; cy++)
    for (let cx = 0; cx < GX; cx++) {
      const v: number[] = [];
      for (let y = cy * CELL; y < (cy + 1) * CELL; y++)
        for (let x = cx * CELL; x < (cx + 1) * CELL; x++) if (label[y * W + x] === mark) v.push(L[y * W + x]!);
      if (v.length < (CELL * CELL) / 16) continue;
      v.sort((a, b) => a - b);
      grid[cy * GX + cx] = v[Math.floor(quantile * (v.length - 1))]!;
    }
  for (let left = true; left;) {
    left = false;
    const from = grid.slice();
    for (let cy = 0; cy < GY; cy++)
      for (let cx = 0; cx < GX; cx++) {
        if (!Number.isNaN(from[cy * GX + cx]!)) continue;
        let s = 0,
          n = 0;
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const v = cy + dy < 0 || cy + dy >= GY ? NaN : from[(cy + dy) * GX + ((cx + dx + GX) % GX)]!;
          if (!Number.isNaN(v)) {
            s += v;
            n++;
          }
        }
        if (n) grid[cy * GX + cx] = s / n;
        else left = true;
      }
  }
  return (x: number, y: number) => {
    const gx = (x + 0.5) / CELL - 0.5,
      gy = Math.min(GY - 1, Math.max(0, (y + 0.5) / CELL - 0.5));
    const x0 = Math.floor(gx),
      y0 = Math.floor(gy),
      fx = gx - x0,
      fy = gy - y0;
    const at = (cx: number, cy: number) => grid[Math.min(GY - 1, cy) * GX + ((cx + GX) % GX)]!;
    return (
      (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) +
      (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy
    );
  };
}

/** `offset`: the true azimuth of the left edge of the photograph, degrees from north toward east. */
export async function fromDaylight(image: Image, offset: number, shape: Outline, debug?: string): Promise<Band> {
  const { W, H, rgb } = image;
  const { coverage, mixed, opened } = outline(image, shape);
  console.log(`outline: ${mixed} mixed pixels, ${opened} in openings`);

  const E = [0, 0, 0];
  for (let y = 0; y < H / 2; y++) {
    const e = Math.PI / 2 - ((y + 0.5) * Math.PI) / H;
    const w = Math.sin(e) * Math.cos(e) * (Math.PI / H) * ((2 * Math.PI) / W); // cos θ · dΩ
    for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) E[c]! += rgb[(y * W + x) * 3 + c]! * w;
  }
  console.log(`irradiance on the ground (image units): ${E.map((v) => v.toPrecision(4)).join(', ')}`);

  const top = coverage.findIndex((a) => a > 0);
  const firstRow = Math.max(0, Math.floor(top / W) - 4),
    rows = H - firstRow;
  const shift = Math.round((offset / 360) * W); // image columns → columns from true north
  const albedo = new Float32Array(W * rows * 3),
    cover = new Float32Array(W * rows);
  for (let y = 0; y < rows; y++)
    for (let j = 0; j < W; j++) {
      const i = (firstRow + y) * W + ((((j - shift) % W) + W) % W),
        o = y * W + j;
      cover[o] = coverage[i]!;
      for (let c = 0; c < 3; c++) albedo[o * 3 + c] = Math.min(1, (Math.PI * rgb[i * 3 + c]!) / E[c]!);
    }
  if (debug) await drawOutline(image, coverage, `${debug}/outline.png`);
  return { W, firstRow, north: offset - (shift * 360) / W, albedo, coverage: cover };
}

/** From 24° to −4° of elevation in the photograph's own azimuth: brightness by rank, and the sky tinted by 1 − α. */
export async function drawOutline({ W, H, rgb }: Image, coverage: Float32Array, path: string) {
  const a = Math.floor((66 / 180) * H),
    h = Math.floor((94 / 180) * H) - a;
  const out = Buffer.alloc(W * h * 3);
  for (let i = 0; i < W * h; i++) {
    const q = a * W + i,
      open = 1 - coverage[q]!;
    for (let c = 0; c < 3; c++) {
      const v = 255 * Math.min(1, (rgb[q * 3 + c]! * 1.2) ** 0.4);
      out[i * 3 + c] = v * (1 - 0.6 * open) + [255, 0, 255][c]! * 0.6 * open;
    }
  }
  await sharp(out, { raw: { width: W, height: h, channels: 3 } })
    .png()
    .toFile(path);
}
