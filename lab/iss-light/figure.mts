// The light curve of the space station out of figure 16 of Caddy & Spitler (2025), doi 10.1007/s40295-025-00502-w, CC BY 4.0:
// the first of its six panels. Its points are coloured by phase angle, so the picture tells time, magnitude and phase.
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { read } from '../../tools/orbits/nasa.ts';

const URL_16 =
  'https://media.springernature.com/full/springer-static/image/art%3A10.1007%2Fs40295-025-00502-w/MediaObjects/40295_2025_502_Fig16_HTML.png';

interface Picture {
  width: number;
  height: number;
  at(x: number, y: number): readonly [number, number, number];
}

/** An RGB picture of 8 bits without interlace, which is what the journal serves. */
function png(file: Buffer): Picture {
  const width = file.readUInt32BE(16),
    height = file.readUInt32BE(20);
  if (file[24] !== 8 || file[25] !== 2 || file[28] !== 0) throw new Error('Not plain RGB');
  const parts: Buffer[] = [];
  for (let o = 8; o < file.length; ) {
    const size = file.readUInt32BE(o);
    if (file.toString('latin1', o + 4, o + 8) === 'IDAT') parts.push(file.subarray(o + 8, o + 8 + size));
    o += size + 12;
  }
  const raw = inflateSync(Buffer.concat(parts)),
    stride = width * 3,
    out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const a = i >= 3 ? out[y * stride + i - 3]! : 0,
        b = y ? out[(y - 1) * stride + i]! : 0,
        c = y && i >= 3 ? out[(y - 1) * stride + i - 3]! : 0;
      const pa = Math.abs(b - c),
        pb = Math.abs(a - c),
        pc = Math.abs(a + b - 2 * c);
      const guess = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter]!;
      out[y * stride + i] = raw[y * (stride + 1) + 1 + i]! + guess;
    }
  }
  return {
    width,
    height,
    at: (x, y) => [out[(y * width + x) * 3]!, out[(y * width + x) * 3 + 1]!, out[(y * width + x) * 3 + 2]!],
  };
}

const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
/** The middles of runs of neighbours. */
function middles(v: number[]) {
  const runs: number[][] = [];
  for (const x of v) {
    const last = runs.at(-1);
    if (last && x - last.at(-1)! <= 1) last.push(x);
    else runs.push([x]);
  }
  return runs.map((r) => (r[0]! + r.at(-1)!) / 2);
}
/** value = a + b·pixel through the ticks. */
function scale(ticks: number[], values: number[], what: string) {
  if (ticks.length !== values.length) throw new Error(`${what}: ${ticks.length} ticks at ${ticks.join(' ')}`);
  const n = ticks.length,
    mx = ticks.reduce((a, b) => a + b) / n,
    my = values.reduce((a, b) => a + b) / n;
  const b =
    ticks.reduce((s, x, i) => s + (x - mx) * (values[i]! - my), 0) / ticks.reduce((s, x) => s + (x - mx) ** 2, 0);
  const off = Math.max(...ticks.map((x, i) => Math.abs(my + b * (x - mx) - values[i]!)));
  console.log(`  ${what}: ${n} ticks, ${(1 / Math.abs(b)).toFixed(2)} px a unit, off by ${off.toFixed(4)} at most`);
  return (x: number) => my + b * (x - mx);
}

export interface Bin {
  /** Seconds after 10:15:00 on the clock of the figure, UTC + 10. */
  seconds: number;
  magnitude: number;
  /** Half the width of the middle 68 % of the points. */
  spread: number;
  phase: number;
  pixels: number;
}

export async function lightCurve(binSeconds: number): Promise<Bin[]> {
  const file = (await read(URL_16))!;
  console.log(`figure 16: ${file.length} bytes, sha256 ${createHash('sha256').update(file).digest('hex')}`);
  const picture = png(file);
  const dark = (x: number, y: number) => Math.max(...picture.at(x, y)) < 110;
  const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
  // The frame of the first panel, and that of the bar beside it.
  const rows = middles(
    range(0, 560).filter((y) => range(60, 560).filter((x) => dark(x, y)).length > 440),
  );
  const top = rows[0]!,
    bottom = rows.at(-1)!;
  const columns = middles(
    range(40, 680).filter((x) => range(Math.ceil(top), Math.floor(bottom)).filter((y) => dark(x, y)).length > 400),
  );
  console.log(`  frame: rows ${rows.join(' ')}, columns ${columns.join(' ')}`);
  const [left, right] = [columns[0]!, columns[1]!],
    barRight = columns.at(-1)!,
    barLeft = columns.at(-2)!;
  const ticksX = middles(range(Math.ceil(left) - 2, Math.floor(right) + 3).filter((x) => dark(x, Math.round(bottom) + 4)));
  const ticksY = middles(range(Math.ceil(top) - 2, Math.floor(bottom) + 3).filter((y) => dark(Math.round(left) - 4, y)));
  const ticksBar = middles(range(Math.ceil(top) - 2, Math.floor(bottom) + 3).filter((y) => dark(Math.round(barRight) + 4, y)));
  const seconds = scale(ticksX, [0, 60, 120, 180, 240, 300, 360], 'time, s'),
    magnitude = scale(ticksY, [-4, -3, -2, -1, 0], 'magnitude'),
    phase = scale(ticksBar, [150, 140, 130, 120, 110, 100, 90, 80], 'phase, degrees');
  const bar = range(Math.ceil(top) + 3, Math.floor(bottom) - 2).map((y) => ({
    phase: phase(y),
    colour: picture.at(Math.round((barLeft + barRight) / 2), y),
  }));
  const points: { s: number; m: number; p: number }[] = [];
  // Above this row are the drawing of the station and the chart of the sky.
  const under = Math.ceil(top + 0.28 * (bottom - top));
  for (let y = under; y < bottom - 2; y++)
    for (let x = Math.ceil(left) + 2; x < right - 2; x++) {
      const c = picture.at(x, y);
      if (Math.max(...c) - Math.min(...c) < 60) continue;
      let best = Infinity,
        p = 0;
      for (const b of bar) {
        const d = Math.hypot(c[0] - b.colour[0], c[1] - b.colour[1], c[2] - b.colour[2]);
        if (d < best) ((best = d), (p = b.phase));
      }
      if (best < 15) points.push({ s: seconds(x), m: magnitude(y), p });
    }
  console.log(`  ${points.length} pixels of points, rows from ${under}`);
  const bins: Bin[] = [];
  const first = Math.floor(Math.min(...points.map((q) => q.s)) / binSeconds);
  for (let k = first; k * binSeconds < 400; k++) {
    const inside = points.filter((q) => q.s >= k * binSeconds && q.s < (k + 1) * binSeconds);
    if (inside.length < 30) continue;
    const m = inside.map((q) => q.m).sort((a, b) => a - b);
    bins.push({
      seconds: inside.reduce((t, q) => t + q.s, 0) / inside.length,
      magnitude: median(m),
      spread: (m[Math.floor(0.84 * m.length)]! - m[Math.floor(0.16 * m.length)]!) / 2,
      phase: median(inside.map((q) => q.p)),
      pixels: inside.length,
    });
  }
  return bins;
}
