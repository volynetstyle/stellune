// The brightness of the space station along its trail on one picture of ALPACA, the all-sky camera on Paranal, by the stars of the same
// picture. The question and the gates are in PARANAL.md.
//
//   node --experimental-transform-types lab/iss-light/alpaca.mts <picture.fits> <folder of data/orbits> [width of the sums, px]
//
// The camera stands still. Where a star and the station fall on the detector is fitted to the stars: a lens that is round about
// an axis near the zenith. What is compared is the count per second: of a star the sum of its trail over the exposure, of the station the
// sum across its trail per pixel of length times the pixels that it goes in a second. → out/<picture>.json, .png, -trail.png
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { aberrateInPlace } from '../../src/astro/apparent.ts';
import { horizontal, observerFrame, type Site } from '../../src/astro/earth.ts';
import { NAIF } from '../../src/astro/ephemeris.ts';
import { Orbit, readOrbit, type OrbitManifest } from '../../src/astro/orbit.ts';
import { observeSatellite } from '../../src/astro/satellite.ts';
import { instant } from '../../src/astro/time.ts';
import { DEG, mul, sub, unit, type Vec3 } from '../../src/astro/vec.ts';
import { loadEphemeris, projectPath } from '../../tests/helpers.ts';

const [file = '', folder = '', width = '8'] = process.argv.slice(2);
const R = Number(width);
const SUN_COLOUR = 0.65;
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b),
    n = s.length;
  return n ? (s[n >> 1]! + s[(n - 1) >> 1]!) / 2 : NaN;
};
const rms = (v: number[]) => Math.sqrt(v.reduce((a, b) => a + b * b, 0) / v.length);
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

// ---- The picture ----
const raw = readFileSync(file);
const cards: string[] = [];
let offset = 0;
for (let end = false; !end; offset += 2880)
  for (let k = 0; k < 36 && !end; k++) {
    const card = raw.toString('latin1', offset + k * 80, offset + k * 80 + 80);
    if (card.startsWith('END ')) end = true;
    else cards.push(card);
  }
const card = (name: string) => {
  const found = cards.find((c) => c.startsWith(name.padEnd(8) + '='));
  return found?.slice(10).split(' /')[0]!.trim().replace(/^'|'$/g, '').trim();
};
const W = Number(card('NAXIS1')),
  H = Number(card('NAXIS2')),
  ZERO = Number(card('BZERO')),
  EXPOSURE = Number(card('EXPTIME')),
  START = Date.parse(card('DATE-OBS') + 'Z'),
  NAME = `ALPACA.${card('DATE-OBS')}`;
if (Number(card('BITPIX')) !== 16) throw Error('Not 16 bits');
const body = raw.subarray(offset, offset + W * H * 2);
body.swap16();
const data = new Int16Array(body.buffer, body.byteOffset, W * H);
const pixel = (x: number, y: number) => data[y * W + x]! + ZERO;
console.log(`${NAME}: ${W} × ${H}, ${EXPOSURE} s, ${card('FILTER')}, gain ${card('EGAIN')} e⁻, darkness at the zenith ${card('SQM_ZEN')}`);

// ---- The sky ----
const PARANAL: Site = { latitude: -24.6275997, longitude: -70.405098, height: 2648 };
const ephemeris = loadEphemeris();
const MIDDLE = START + EXPOSURE * 500;
await ephemeris.prepare(instant(MIDDLE).tdbSec);

/** As the air of Paranal lifts it: Bennett's formula at 743 hPa. */
function lifted(d: Vec3): Vec3 {
  const { azimuth, elevation } = horizontal(d),
    h = elevation / DEG;
  const up = elevation + ((0.73 * 1.02) / 60 / Math.tan((h + 10.3 / (h + 5.11)) * DEG)) * DEG;
  return [Math.cos(up) * Math.sin(azimuth), Math.cos(up) * Math.cos(azimuth), Math.sin(up)];
}

interface Star {
  v: number;
  /** Right ascension and declination, degrees. */
  sky: string;
  /** B − V. */
  colour: number;
  /** At the opening of the shutter, in the middle and at its closing, ENU. */
  way: [Vec3, Vec3, Vec3];
  up: number;
  /** Light of others within 0.6°, as a share of its own. */
  others: number;
}
/** The inverse of Ballesteros' formula, by which the colour temperature of the file was made. */
function colourOf(kelvin: number) {
  let lo = -0.4,
    hi = 2.5;
  for (let i = 0; i < 40; i++) {
    const b = (lo + hi) / 2;
    if (4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62)) > kelvin) lo = b;
    else hi = b;
  }
  return (lo + hi) / 2;
}
const stars: Star[] = [];
{
  const moments = [START, MIDDLE, START + EXPOSURE * 1000].map((ms) => {
    const t = instant(ms),
      frame = observerFrame(PARANAL, t);
    return { t, frame, velocity: ephemeris.chunk(t.tdbSec).state(NAIF.earth, t.tdbSec).velocity };
  });
  const years = moments[1]!.t.ttSec / 86400 / 365.25;
  for (const catalogue of ['hyg', 'gaia']) {
    const { levels } = JSON.parse(readFileSync(projectPath(`public/data/sky/${catalogue}.json`), 'utf8')) as {
      levels: { tiles: [number][] }[];
    };
    for (const level of [0, 1])
      for (const [tile] of levels[level]!.tiles) {
        const bytes = readFileSync(projectPath(`public/data/sky/${catalogue}/L${level}/${tile}.bin`)),
          r = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
        for (let o = 0; o + 9 <= r.length; o += 9) {
          const u = unit([r[o]! + r[o + 3]! * years, r[o + 1]! + r[o + 4]! * years, r[o + 2]! + r[o + 5]! * years]);
          if (mul(moments[1]!.frame.gcrsToEnu, u)[2] < 0.1) continue;
          const way = moments.map(({ frame, velocity }) => lifted(mul(frame.gcrsToEnu, aberrateInPlace([...u], velocity))));
          stars.push({ v: r[o + 7]!, sky: `${((Math.atan2(u[1], u[0]) / DEG + 360) % 360).toFixed(2)} ${(Math.asin(u[2]) / DEG).toFixed(2)}`, colour: colourOf(r[o + 8]!), way: way as Star['way'], up: Math.asin(way[1]![2]), others: 0 });
        }
      }
  }
}
stars.sort((a, b) => a.v - b.v);
// A close companion is one star to the camera; whatever else is near spoils the sum or the ground beside it.
{
  const near = Math.cos(0.6 * DEG),
    one = Math.cos(1.5 * (DEG / 60)),
    gone = new Set<Star>();
  const flux = (v: number) => 10 ** (-0.4 * v);
  for (const a of stars) {
    if (a.v > 6.3) break;
    if (gone.has(a)) continue;
    const u = a.way[1];
    let own = flux(a.v),
      other = 0,
      blue = own * 10 ** (-0.4 * a.colour);
    for (const b of stars) {
      if (b === a || gone.has(b) || b.v > a.v + 6) continue;
      const w = b.way[1],
        c = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
      if (c < near) continue;
      if (c > one && b.v >= a.v) {
        own += flux(b.v);
        blue += flux(b.v) * 10 ** (-0.4 * b.colour);
        gone.add(b);
      } else other += flux(b.v);
    }
    a.v = -2.5 * Math.log10(own);
    a.colour = -2.5 * Math.log10(blue / own);
    a.others = other / own;
  }
  for (let i = stars.length - 1; i >= 0; i--) if (gone.has(stars[i]!)) stars.splice(i, 1);
}
console.log(`${stars.length} stars of V < 8 over 6°, ${stars.filter((s) => s.v < 6).length} of V < 6`);

// ---- The lens ----
/** x0, y0, two tilts of the axis, turn, and the distance from the axis as an odd polynomial of the angle. */
type Lens = number[];
let mirror = 1;
/** What is left over such a lens, in x and in y: polynomials of the place on the detector. */
let plate: [number[], number[]] = [[], []];
const powers = (degree: number) => {
  const list: [number, number][] = [];
  for (let n = 0; n <= degree; n++) for (let j = 0; j <= n; j++) list.push([n - j, j]);
  return list;
};
const ORDER = powers(5);
const monomials = (x: number, y: number, count: number) => {
  const u = x / (W / 2) - 1,
    v = y / (H / 2) - 1;
  return ORDER.slice(0, count).map(([i, j]) => u ** i * v ** j);
};
function project(p: Lens, d: Vec3): [number, number] {
  const ca = Math.cos(p[2]!),
    sa = Math.sin(p[2]!),
    cb = Math.cos(p[3]!),
    sb = Math.sin(p[3]!);
  const y = ca * d[1] - sa * d[2],
    z1 = sa * d[1] + ca * d[2],
    x = cb * d[0] + sb * z1,
    z = -sb * d[0] + cb * z1;
  const angle = Math.atan2(Math.hypot(x, y), z),
    q = angle * angle,
    r = angle * (p[5]! + q * (p[6]! + q * (p[7]! + q * p[8]!))),
    a = Math.atan2(x, y) + p[4]!;
  const px = p[0]! + mirror * r * Math.sin(a),
    py = p[1]! + r * Math.cos(a),
    m = monomials(px, py, plate[0].length);
  return [px + m.reduce((t, v, k) => t + v * plate[0][k]!, 0), py + m.reduce((t, v, k) => t + v * plate[1][k]!, 0)];
}

// Means of 8 × 8 pixels, and the bright spots among them.
const B = 8,
  cw = Math.floor(W / B),
  ch = Math.floor(H / B),
  coarse = new Float32Array(cw * ch);
for (let y = 0; y < ch * B; y++) {
  const row = Math.floor(y / B) * cw;
  for (let x = 0; x < cw * B; x++) coarse[row + (x >> 3)]! += pixel(x, y) / (B * B);
}
const spots: { x: number; y: number; over: number }[] = [];
for (let y = 6; y < ch - 6; y++)
  for (let x = 6; x < cw - 6; x++) {
    const c = coarse[y * cw + x]!;
    let highest = true;
    for (let j = -2; j <= 2 && highest; j++) for (let i = -2; i <= 2; i++) if (coarse[(y + j) * cw + x + i]! > c) highest = false;
    if (!highest) continue;
    const ring: number[] = [];
    for (let k = -6; k <= 6; k++) ring.push(coarse[(y - 6) * cw + x + k]!, coarse[(y + 6) * cw + x + k]!, coarse[(y + k) * cw + x - 6]!, coarse[(y + k) * cw + x + 6]!);
    spots.push({ x, y, over: c - median(ring) });
  }
spots.sort((a, b) => b.over - a.over);
let lens: Lens = [];
{
  const map = new Uint8Array(cw * ch);
  for (const { x, y } of spots.slice(0, 250))
    for (let j = -4; j <= 4; j++)
      for (let i = -4; i <= 4; i++) {
        const k = (y + j) * cw + x + i;
        if (i * i + j * j <= 16 && k >= 0 && k < map.length) map[k] = 1;
      }
  const bright = stars.filter((s) => s.up > 30 * DEG).slice(0, 90);
  const angles = bright.map((s) => Math.PI / 2 - s.up),
    turns = bright.map((s) => Math.atan2(s.way[1][0], s.way[1][1]));
  let best = { score: 0, text: '', second: 0 };
  for (const kind of ['even', 'area'] as const)
    for (let scale = 28; scale < 56; scale *= 1.01) {
      const radii = angles.map((a) => ((kind === 'even' ? a : 2 * Math.sin(a / 2)) * scale) / DEG / B);
      for (const m of [1, -1])
        for (let turn = 0; turn < 360; turn += 0.5) {
          const xs = radii.map((r, i) => m * r * Math.sin(turns[i]! + turn * DEG)),
            ys = radii.map((r, i) => r * Math.cos(turns[i]! + turn * DEG));
          for (let oy = -24; oy <= 24; oy += 6)
            for (let ox = -24; ox <= 24; ox += 6) {
              let score = 0;
              for (let i = 0; i < xs.length; i++) {
                const x = Math.round(cw / 2 + ox + xs[i]!),
                  y = Math.round(ch / 2 + oy + ys[i]!);
                if (x >= 0 && x < cw && y >= 0 && y < ch) score += map[y * cw + x]!;
              }
              if (score > best.score) {
                best = { score, text: `${kind}, ${scale.toFixed(1)} px/°, mirror ${m}, turn ${turn}°, centre ${ox * B}, ${oy * B}`, second: best.score };
                mirror = m;
                const f = scale / DEG;
                lens = [W / 2 + ox * B, H / 2 + oy * B, 0, 0, turn * DEG, f, kind === 'even' ? 0 : -f / 24, 0, 0];
              }
            }
        }
    }
  console.log(`the sky is found: ${best.score} of ${bright.length} stars on the ${Math.min(250, spots.length)} brightest spots (${best.text})`);
}

/** The sum within `r` of a line, over the median of the ring about it, and its centre. */
function sum(line: [number, number][], r: number) {
  const xs = line.map((p) => p[0]),
    ys = line.map((p) => p[1]),
    out = r + 16;
  const x0 = Math.floor(Math.min(...xs) - out),
    x1 = Math.ceil(Math.max(...xs) + out),
    y0 = Math.floor(Math.min(...ys) - out),
    y1 = Math.ceil(Math.max(...ys) + out);
  if (x0 < 0 || y0 < 0 || x1 >= W || y1 >= H) return undefined;
  const ring: number[] = [],
    inside: [number, number, number][] = [];
  let peak = 0;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      let d = Infinity;
      for (let k = 0; k + 1 < line.length; k++) {
        const [ax, ay] = line[k]!,
          [bx, by] = line[k + 1]!,
          lx = bx - ax,
          ly = by - ay,
          t = Math.min(1, Math.max(0, ((x - ax) * lx + (y - ay) * ly) / (lx * lx + ly * ly || 1)));
        d = Math.min(d, (x - ax - t * lx) ** 2 + (y - ay - t * ly) ** 2);
      }
      d = Math.sqrt(d);
      const c = pixel(x, y);
      if (d <= r) {
        inside.push([x, y, c]);
        peak = Math.max(peak, c);
      } else if (d > r + 5 && d <= out) ring.push(c);
    }
  const ground = median(ring),
    spread = 1.4826 * median(ring.map((c) => Math.abs(c - ground)));
  let total = 0,
    mx = 0,
    my = 0;
  for (const [x, y, c] of inside) {
    total += c - ground;
    mx += x * (c - ground);
    my += y * (c - ground);
  }
  return { total, x: mx / total, y: my / total, peak, error: spread * Math.sqrt(inside.length * (1 + inside.length / ring.length)) };
}
const trailOf = (s: Star) => s.way.map((d) => project(lens, d)) as [number, number][];

/** Gauss–Newton with the derivatives by differences. */
function fit(points: { s: Star; x: number; y: number }[], free: readonly number[]) {
  const steps = [1, 1, 1e-4, 1e-4, 1e-4, 1, 1, 1, 1],
    n = free.length;
  for (let round = 0; round < 8; round++) {
    const A = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
    for (const { s, x, y } of points) {
      const at = project(lens, s.way[1]);
      const rows = free.map((k) => {
        const moved = [...lens],
          h = steps[k]!;
        moved[k]! += h;
        const to = project(moved, s.way[1]);
        return [(to[0] - at[0]) / h, (to[1] - at[1]) / h] as const;
      });
      const miss = [x - at[0], y - at[1]] as const;
      for (const axis of [0, 1] as const)
        for (let i = 0; i < n; i++) {
          for (let j = 0; j < n; j++) A[i]![j]! += rows[i]![axis] * rows[j]![axis];
          A[i]![n]! += rows[i]![axis] * miss[axis];
        }
    }
    const change = solve(A);
    free.forEach((k, i) => (lens[k]! += change[i]!));
  }
}
/** The plate over the lens as it is. */
function fitPlate(points: { s: Star; x: number; y: number }[], degree: number) {
  const n = powers(degree).length;
  plate = [[], []];
  const systems = [0, 1].map(() => Array.from({ length: n }, () => new Array<number>(n + 1).fill(0)));
  for (const { s, x, y } of points) {
    const at = project(lens, s.way[1]),
      m = monomials(at[0], at[1], n),
      miss = [x - at[0], y - at[1]];
    for (const axis of [0, 1])
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) systems[axis]![i]![j]! += m[i]! * m[j]!;
        systems[axis]![i]![n]! += m[i]! * miss[axis]!;
      }
  }
  plate = [solve(systems[0]!), solve(systems[1]!)];
}
function solve(A: number[][]) {
  const n = A.length,
    size = A.map((row, i) => Math.sqrt(row[i]!) || 1);
  const M = A.map((row, i) => row.map((v, j) => v / size[i]! / (j < n ? size[j]! : 1)));
  for (let i = 0; i < n; i++) M[i]![i]! += 1e-10;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(M[k]![i]!) > Math.abs(M[p]![i]!)) p = k;
    [M[i], M[p]] = [M[p]!, M[i]!];
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = M[k]![i]! / M[i]![i]!;
      for (let j = i; j <= n; j++) M[k]![j]! -= f * M[i]![j]!;
    }
  }
  return M.map((row, i) => row[n]! / row[i]! / size[i]!);
}

// Ever closer about where the lens puts the stars. The first rounds use the bright ones near the axis.
let matched: { s: Star; x: number; y: number }[] = [];
for (const [reach, faint, low, free] of [
  [40, 3.2, 40, [0, 1, 4, 5]],
  [24, 3.8, 30, [0, 1, 4, 5, 6]],
  [14, 4.5, 20, [0, 1, 2, 3, 4, 5, 6]],
  [8, 5, 12, [0, 1, 2, 3, 4, 5, 6, 7]],
  [12, 4.5, 12, [0, 1, 2, 3, 4, 5, 6, 7, 8]],
  [14, 4.5, 12, 3],
  [8, 5, 12, 4],
  [4, 5.5, 12, 5],
] as const) {
  matched = [];
  for (const s of stars) {
    if (s.v > faint) break;
    if (s.up < low * DEG || s.others > 0.2) continue;
    const line = trailOf(s);
    let best = { total: -Infinity, dx: 0, dy: 0 };
    const grid = reach > 10 ? 2 : 1;
    const samples: [number, number][] = [];
    for (let k = 0; k <= 10; k++) {
      const [a, b] = k < 5 ? [line[0]!, line[1]!] : [line[1]!, line[2]!],
        f = k < 5 ? k / 5 : (k - 5) / 5;
      samples.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    }
    if (samples.some(([x, y]) => x < 70 || y < 70 || x > W - 70 || y > H - 70)) continue;
    for (let dy = -reach; dy <= reach; dy += grid)
      for (let dx = -reach; dx <= reach; dx += grid) {
        if (dx * dx + dy * dy > reach * reach) continue;
        let total = 0;
        for (const [x, y] of samples) {
          const px = Math.round(x + dx),
            py = Math.round(y + dy);
          total += pixel(px, py) + pixel(px + 1, py) + pixel(px - 1, py) + pixel(px, py + 1) + pixel(px, py - 1);
        }
        if (total > best.total) best = { total, dx, dy };
      }
    let { dx, dy } = best,
      good = true;
    for (let k = 0; k < 3 && good; k++) {
      const q = sum(line.map(([x, y]) => [x + dx, y + dy]), 6);
      const middle = [(line[0]![0] + 2 * line[1]![0] + line[2]![0]) / 4, (line[0]![1] + 2 * line[1]![1] + line[2]![1]) / 4] as const;
      if (!q || q.total < 15 * q.error) good = false;
      else [dx, dy] = [q.x - middle[0], q.y - middle[1]];
      if (Math.hypot(dx, dy) > reach + 3) good = false;
    }
    if (good) matched.push({ s, x: line[1]![0] + dx, y: line[1]![1] + dy });
  }
  for (let k = 0; k < 3; k++) {
    if (typeof free === 'number') fitPlate(matched, free);
    else fit(matched, free);
    const off = matched.map(({ s, x, y }) => Math.hypot(project(lens, s.way[1])[0] - x, project(lens, s.way[1])[1] - y)),
      limit = Math.max(1, (typeof free === 'number' ? 5 : 3.5) * median(off));
    matched = matched.filter((_, i) => off[i]! < limit);
  }
  const off = matched.map(({ s, x, y }) => Math.hypot(project(lens, s.way[1])[0] - x, project(lens, s.way[1])[1] - y));
  console.log(`  within ${reach} px: ${matched.length} stars, ${rms(off).toFixed(2)} px r.m.s., ${median(off).toFixed(2)} in the median`);
}
const SCALE = lens[5]! * DEG;
console.log(`lens: centre ${lens[0]!.toFixed(1)}, ${lens[1]!.toFixed(1)}; axis off the zenith by ${(Math.hypot(lens[2]!, lens[3]!) / DEG).toFixed(2)}°; ${SCALE.toFixed(2)} px/° on the axis; terms ${lens.slice(6).map((v) => (v / lens[5]!).toFixed(4)).join(', ')}`);

// ---- The station ----
const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as OrbitManifest;
const now = instant(MIDDLE).ttSec,
  chunk = manifest.chunks.find((c) => c.start + 300 <= now && c.end - 300 >= now)!,
  bytes = readFileSync(join(folder, chunk.file)),
  orbit = new Orbit(readOrbit(new Uint8Array(bytes).buffer));
function station(seconds: number) {
  const t = instant(START + seconds * 1000),
    frame = observerFrame(PARANAL, t),
    seen = observeSatellite(orbit, ephemeris.chunk(t.tdbSec), frame, t)!;
  const at = lifted(seen.direction);
  return { at, place: project(lens, at), up: Math.asin(at[2]), azimuth: horizontal(at).azimuth, phase: seen.phaseAngle, km: seen.distanceKm, daylight: seen.daylight, age: (t.ttSec - seen.published) / 3600 };
}
console.log(`the way was published ${station(EXPOSURE / 2).age.toFixed(1)} h before`);
/** Places along its trail, some 10 px apart: the stars beside it take no part in anything. */
const track = Array.from({ length: EXPOSURE * 4 + 1 }, (_, k) => station(k / 4).place);

// ---- The light of the stars ----
interface Measured {
  s: Star;
  /** What sums half as wide again add to it, mag. */
  growth: number;
  /** V − instrumental magnitude. */
  zero: number;
  error: number;
  angle: number;
  turn: number;
}
/** What the zero point depends on: the colour, the angle from the zenith (air and lens together), and the side of the sky. */
const terms = (angle: number, turn: number, colour: number) => {
  const air = 1 / Math.cos(angle) - 1;
  return [1, colour, air, colour * air, angle ** 2, angle ** 4, angle * Math.sin(turn), angle * Math.cos(turn)];
};
function calibrate(r: number) {
  const list: Measured[] = [];
  for (const s of stars) {
    if (s.v > 6) break;
    if (s.v < 2 || s.up < 20 * DEG || s.others > 0.03 || s.colour < -0.3 || s.colour > 1.7) continue;
    const line = trailOf(s);
    if (track.some(([x, y]) => Math.hypot(x - line[1]![0], y - line[1]![1]) < 50)) continue;
    const q = sum(line, r);
    if (!q || q.total < 10 * q.error || q.peak > 60_000) continue;
    const { azimuth } = horizontal(s.way[1]),
      more = sum(line, r * 1.5);
    if (!more || !(more.total > 0)) continue;
    list.push({ s, growth: 2.5 * Math.log10(more.total / q.total), zero: s.v + 2.5 * Math.log10(q.total / EXPOSURE), error: (1.0857 * q.error) / q.total, angle: Math.PI / 2 - s.up, turn: azimuth });
  }
  // A star whose sum goes on growing beside the others has something next to it that the catalogue does not tell: a beam, a dome, a planet.
  const usual = median(list.map((m) => m.growth)),
    before = list.length,
    clean = list.filter((m) => Math.abs(m.growth - usual) < 0.06);
  list.length = 0;
  list.push(...clean);
  const learn = list.filter((_, i) => i % 2 === 0),
    test = list.filter((_, i) => i % 2 === 1);
  let c: number[] = [];
  const zero = (angle: number, turn: number, colour: number) => terms(angle, turn, colour).reduce((a, t, k) => a + t * c[k]!, 0);
  const rest = (m: Measured) => m.zero - zero(m.angle, m.turn, m.s.colour);
  let used = learn;
  for (let round = 0; round < 6; round++) {
    const n = 8,
      A = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
    for (const m of used) {
      const t = terms(m.angle, m.turn, m.s.colour),
        w = 1 / (m.error ** 2 + 0.03 ** 2);
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) A[i]![j]! += w * t[i]! * t[j]!;
        A[i]![n]! += w * t[i]! * m.zero;
      }
    }
    c = solve(A);
    const limit = Math.max(0.05, 3 * 1.4826 * median(learn.map((m) => Math.abs(rest(m)))));
    used = learn.filter((m) => Math.abs(rest(m)) < limit);
  }
  return { list, before, usual, learn, used, test, zero, rest, c: () => c };
}
const sky = calibrate(R),
  wide = calibrate(R * 1.5);
{
  const off = sky.test.map(sky.rest),
    out = off.filter((x) => Math.abs(x) > 0.3).length;
  console.log(`stars of V 2–6 over 20°: ${sky.before}, ${sky.list.length} with nothing beside them (sums half as wide again add ${sky.usual.toFixed(3)}); fitted to ${sky.used.length} of ${sky.learn.length}; the other ${off.length} are off by ${rms(off).toFixed(3)} mag r.m.s., mean ${(off.reduce((a, b) => a + b, 0) / off.length).toFixed(3)}, median size ${median(off.map(Math.abs)).toFixed(3)}, ${out} by more than 0.3`);
  const kept = sky.test.filter((m) => Math.abs(sky.rest(m)) < 0.3),
    mv = kept.reduce((a, m) => a + m.s.v, 0) / kept.length,
    slope = kept.reduce((a, m) => a + (m.s.v - mv) * sky.rest(m), 0) / kept.reduce((a, m) => a + (m.s.v - mv) ** 2, 0);
  console.log(`  without those: ${rms(kept.map(sky.rest)).toFixed(3)} mag r.m.s.; slope with V ${slope.toFixed(4)} mag per mag`);
  for (const [lo, hi] of [[2, 3], [3, 4], [4, 5], [5, 6]] as const) {
    const part = sky.test.filter((m) => m.s.v >= lo && m.s.v < hi).map(sky.rest);
    console.log(`  V ${lo}–${hi}: ${String(part.length).padStart(3)} stars, ${part.length ? `median ${median(part).toFixed(3)}, ${rms(part).toFixed(3)} r.m.s.` : ''}`);
  }
  for (const [lo, hi] of [[20, 30], [30, 45], [45, 60], [60, 90]] as const) {
    const part = sky.test.filter((m) => m.s.up >= lo * DEG && m.s.up < hi * DEG).map(sky.rest);
    console.log(`  up ${lo}–${hi}°: ${String(part.length).padStart(3)} stars, ${part.length ? `median ${median(part).toFixed(3)}, ${rms(part).toFixed(3)} r.m.s.` : ''}`);
  }
  for (const m of sky.test.filter((m) => Math.abs(sky.rest(m)) > 0.2)) {
    const at = trailOf(m.s)[1]!;
    console.log(`    off by ${sky.rest(m).toFixed(2)}: V ${m.s.v.toFixed(2)}, B − V ${m.s.colour.toFixed(2)}, J2000 ${m.s.sky}, up ${(m.s.up / DEG).toFixed(0)}°, at ${at.map((v) => Math.round(v)).join(', ')}, ± ${m.error.toFixed(3)}, grows ${m.growth.toFixed(3)}`);
  }
  console.log(`  terms: ${sky.c().map((v) => v.toFixed(3)).join(', ')} (1, colour, air, colour × air, angle², angle⁴, east, north)`);
}

// ---- The trail ----
const SIDE = 60,
  ahead = 6;
interface Step {
  t: number;
  speed: number;
  x: number;
  y: number;
  /** Values across the trail, from −SIDE to SIDE. */
  across: Float32Array;
}
const steps: Step[] = [];
for (let t = -ahead; t < EXPOSURE + ahead; ) {
  const a = station(t),
    b = station(t + 0.1),
    dx = (b.place[0] - a.place[0]) / 0.1,
    dy = (b.place[1] - a.place[1]) / 0.1,
    speed = Math.hypot(dx, dy);
  if (a.up > 10 * DEG) {
    const across = new Float32Array(2 * SIDE + 1).fill(NaN);
    for (let s = -SIDE; s <= SIDE; s++) {
      const x = a.place[0] - (dy / speed) * s,
        y = a.place[1] + (dx / speed) * s,
        i = Math.floor(x),
        j = Math.floor(y),
        u = x - i,
        v = y - j;
      if (i < 0 || j < 0 || i + 1 >= W || j + 1 >= H) continue;
      across[s + SIDE] = (pixel(i, j) * (1 - u) + pixel(i + 1, j) * u) * (1 - v) + (pixel(i, j + 1) * (1 - u) + pixel(i + 1, j + 1) * u) * v;
    }
    steps.push({ t, speed, x: a.place[0], y: a.place[1], across });
  }
  t += 1 / speed;
}
/** The median along a piece of the trail, for every pixel across it. */
const profile = (part: Step[]) => Array.from({ length: 2 * SIDE + 1 }, (_, s) => median(part.map((p) => p.across[s]!).filter((v) => !Number.isNaN(v))));

// Where it lies beside the line that the way tells.
const beside: { t: number; off: number }[] = [];
for (let t = 0; t < EXPOSURE; t += 2) {
  const part = steps.filter((p) => p.t >= t && p.t < t + 2);
  if (!part.length || station(t + 1).daylight < 1) continue;
  const line = profile(part),
    ground = median(line),
    spread = 1.4826 * median(line.map((v) => Math.abs(v - ground)));
  let top = 0;
  for (let s = 1; s < line.length - 1; s++) if (line[s]! > line[top]!) top = s;
  if (!(line[top]! >= ground + 8 * spread)) continue;
  let total = 0,
    first = 0;
  for (let s = Math.max(0, top - 6); s <= Math.min(line.length - 1, top + 6); s++) {
    total += line[s]! - ground;
    first += s * (line[s]! - ground);
  }
  beside.push({ t: t + 1, off: first / total - SIDE });
}
if (!beside.length) console.log('the trail is not found');
const middleOff = median(beside.map((b) => b.off));
/** A straight line in time through what was found, without what is far from it. */
let drift = [middleOff, 0] as [number, number];
for (let round = 0; round < 4; round++) {
  const near = beside.filter((b) => Math.abs(b.off - drift[0] - drift[1] * (b.t - 60)) < (round ? 3 : 8)),
    n = near.length;
  if (n < 5) break;
  const mt = near.reduce((a, b) => a + b.t - 60, 0) / n,
    mo = near.reduce((a, b) => a + b.off, 0) / n,
    k = near.reduce((a, b) => a + (b.t - 60 - mt) * (b.off - mo), 0) / near.reduce((a, b) => a + (b.t - 60 - mt) ** 2, 0);
  drift = [mo - k * mt, k];
}
console.log(`the trail is found in ${beside.length} pieces of 2 s, beside its line by ${middleOff.toFixed(2)} px in the median (${(middleOff / SCALE).toFixed(3)}°), at most ${Math.max(...beside.map((b) => Math.abs(b.off))).toFixed(1)} px: ${beside.filter((_, k) => k % 6 === 0).map((b) => `${b.t}: ${b.off.toFixed(1)}`).join(', ')}`);

// Steps with a star of V < 7 in the sum are left out; what is on the ground beside it does not move a median.
const starry = new Uint8Array(steps.length);
for (const s of stars) {
  if (s.v > 7) continue;
  const line = trailOf(s),
    [cx, cy] = line[1]!;
  for (let k = 0; k < steps.length; k++) {
    const p = steps[k]!;
    if (Math.abs(p.x - cx) > 40 || Math.abs(p.y - cy) > 40) continue;
    for (const f of [0, 0.25, 0.5, 0.75, 1]) {
      const [a, b, g] = f < 0.5 ? [line[0]!, line[1]!, f * 2] : [line[1]!, line[2]!, f * 2 - 1];
      if (Math.hypot(a[0] + (b[0] - a[0]) * g - p.x, a[1] + (b[1] - a[1]) * g - p.y) < R + 4) starry[k] = 1;
    }
  }
}
/** The sum across the trail of one step within r, over the ground at its sides: counts per pixel of length. */
function across(p: Step, r: number) {
  const centre = SIDE + drift[0] + drift[1] * (p.t - 60),
    ground: number[] = [];
  let total = 0,
    weight = 0,
    peak = 0;
  for (let s = 0; s <= 2 * SIDE; s++) {
    const d = Math.abs(s - centre),
      v = p.across[s]!;
    if (Number.isNaN(v)) continue;
    const w = Math.min(1, Math.max(0, r + 0.5 - d));
    total += w * v;
    weight += w;
    if (w) peak = Math.max(peak, v);
    if (d > 1.5 * R + 6 && d < 1.5 * R + 30) ground.push(v);
  }
  return { total: total - weight * median(ground), peak };
}
interface Second {
  t: number;
  phase: number;
  km: number;
  up: number;
  daylight: number;
  v: number;
  wide: number;
  error: number;
  /** V at 1000 km. */
  at1000: number;
  line2005: number;
  peak: number;
}
const seconds: Second[] = [];
const index = steps.map((_, k) => k);
for (let t = -3; t < EXPOSURE + 3; t++) {
  const all = index.filter((k) => steps[k]!.t >= t && steps[k]!.t < t + 1),
    part = all.filter((k) => !starry[k]);
  if (part.length < 8) continue;
  const q = station(t + 0.5),
    angle = Math.PI / 2 - q.up;
  const sums = part.map((k) => across(steps[k]!, R)),
    speed = median(part.map((k) => steps[k]!.speed)),
    rate = median(sums.map((s) => s.total)) * speed,
    broad = median(part.map((k) => across(steps[k]!, R * 1.5).total)) * speed,
    spread = (1.4826 * median(sums.map((s) => Math.abs(s.total - rate / speed))) * 1.2533) / Math.sqrt(part.length / 3);
  const v = sky.zero(angle, q.azimuth, SUN_COLOUR) - 2.5 * Math.log10(rate),
    w = wide.zero(angle, q.azimuth, SUN_COLOUR) - 2.5 * Math.log10(broad);
  seconds.push({
    t: t + 0.5, phase: q.phase / DEG, km: q.km, up: q.up / DEG, daylight: q.daylight, v, wide: w,
    error: (1.0857 * spread * speed) / rate, at1000: v - 5 * Math.log10(q.km / 1000),
    line2005: -1.9506 + 0.4215 * q.phase, peak: Math.max(...sums.map((s) => s.peak)),
  }); // prettier-ignore
}

// The shutter: where the trail begins and ends, if the station was sunlit then.
for (const [name, edge, sign] of [['opens', 0, 1], ['closes', EXPOSURE, -1]] as const) {
  if (!(station(edge).daylight > 1.5) || station(edge).up < 15 * DEG) continue;
  const level = (from: number, to: number) => median(steps.filter((p) => p.t >= Math.min(from, to) && p.t < Math.max(from, to)).map((p) => across(p, R).total));
  const inside = level(edge + sign * 1, edge + sign * 3),
    outside = level(edge - sign * 1.5, edge - sign * 4);
  // The place of the step that parts what is brighter than half from what is not with the fewest exceptions.
  const near = steps.filter((p) => Math.abs(p.t - edge) < 3).map((p) => ({ t: p.t, on: across(p, R).total > (inside + outside) / 2 }));
  let best = { wrong: Infinity, t: NaN };
  for (const { t } of near) {
    const wrong = near.filter((p) => p.on !== (p.t - t) * sign >= 0).length;
    if (wrong < best.wrong) best = { wrong, t };
  }
  console.log(`the shutter ${name} ${(best.t - edge).toFixed(3)} s from where the picture's clock puts it (${best.wrong} steps of ${near.length} do not fit; inside ${inside.toFixed(0)}, outside ${outside.toFixed(0)} counts per px; row ${Math.round(station(best.t).place[1])}, ${near.length ? (near.length / 6).toFixed(0) : 0} px/s)`);
}

const lit = seconds.filter((q) => q.daylight > 1.5 && q.t > 0 && q.t < EXPOSURE && q.up > 20 && Number.isFinite(q.v));
console.log(`peak: ${lit.filter((q) => q.peak > 60_000).length} of ${lit.length} s over 60 000, the highest ${Math.round(Math.max(...lit.map((q) => q.peak)))}`);
const change = lit.map((q) => q.wide - q.v);
console.log(`sums half as wide again change it by ${median(change).toFixed(3)} mag in the median, at most ${Math.max(...change.map(Math.abs)).toFixed(3)}`);
const tone = (b: number) => median(lit.map((q) => sky.zero(Math.PI / 2 - q.up * DEG, 0, b) - sky.zero(Math.PI / 2 - q.up * DEG, 0, SUN_COLOUR)));
console.log(`if its B − V were 0.3 less: ${tone(SUN_COLOUR - 0.3).toFixed(3)} mag; 0.3 more: ${tone(SUN_COLOUR + 0.3).toFixed(3)}`);
console.log('    t     phase     km    up  daylight      V    ±     at 1000 km   2005   peak');
for (const q of seconds)
  if (Math.floor(q.t) % 5 === 0 || (q.daylight < 6 && q.daylight > -2 && Math.floor(q.t) % 2 === 0) || q.t < 2 || q.t > EXPOSURE - 2)
    console.log(`${q.t.toFixed(1).padStart(6)}  ${q.phase.toFixed(1).padStart(6)}  ${q.km.toFixed(0).padStart(5)}  ${q.up.toFixed(1)}  ${q.daylight.toFixed(1).padStart(6)}  ${q.v.toFixed(2).padStart(7)}  ${q.error.toFixed(2)}  ${q.at1000.toFixed(2).padStart(7)}  ${q.line2005.toFixed(2).padStart(9)}  ${q.peak.toFixed(0).padStart(6)}`);

// ---- To look at ----
mkdirSync('lab/iss-light/out', { recursive: true });
const out = `lab/iss-light/out/${NAME.replaceAll(':', '-')}`;
writeFileSync(`${out}.json`, JSON.stringify({ name: NAME, lens, mirror, plate, matched: matched.length, zero: sky.c(), beside, seconds: seconds.map((q) => Object.fromEntries(Object.entries(q).map(([k, v]) => [k, round(v, 3)]))) }));
const shades = (values: Float32Array | number[], lo: number, hi: number) =>
  Uint8Array.from(values, (v) => (Number.isNaN(v) ? 0 : 255 * Math.sqrt(Math.min(1, Math.max(0, (v - lo) / (hi - lo))))));
const sorted = [...coarse].sort((a, b) => a - b);
const whole = shades(coarse, sorted[Math.floor(sorted.length * 0.1)]!, sorted[Math.floor(sorted.length * 0.997)]!);
// Where the way says the trail is, a dot each 5 s, and the stars of the lens.
for (let t = 0; t <= EXPOSURE; t += 5) {
  const [x, y] = station(t).place,
    k = Math.round(y / B) * cw + Math.round(x / B);
  for (const d of [-3 * cw, 3 * cw, -3, 3]) if (k + d >= 0 && k + d < whole.length) whole[k + d] = 255;
}
await sharp(whole, { raw: { width: cw, height: ch, channels: 1 } }).png().toFile(`${out}.png`);
// The trail made straight: time to the right, a column for 4 steps.
const columns = Math.floor(steps.length / 4),
  strip: number[] = [];
for (let s = 0; s <= 2 * SIDE; s++) for (let c = 0; c < columns; c++) strip.push(median([0, 1, 2, 3].map((k) => steps[4 * c + k]!.across[s]!)));
const ordered = strip.filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
await sharp(shades(strip, ordered[Math.floor(ordered.length * 0.05)]!, ordered[Math.floor(ordered.length * 0.995)]!), { raw: { width: columns, height: 2 * SIDE + 1, channels: 1 } })
  .png()
  .toFile(`${out}-trail.png`);
