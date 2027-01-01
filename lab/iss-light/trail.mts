// The brightness of the space station along its trail on one picture of ALPACA or MASCOT, the all-sky cameras on Paranal, by the stars of
// the same picture. The question and the gates are in PARANAL.md.
//
//   node --experimental-transform-types lab/iss-light/trail.mts <picture.fits> <folder of data/orbits>
//
// ALPACA follows the stars while its shutter is open: they are points, and the station is seen against them. Where a direction falls on
// the detector is fitted to the stars: a lens that is round about an axis near the zenith, and what is left over it. What is compared is the count per second: of a star the sum of its trail over the exposure, of the station the
// sum across its trail per pixel of length times the pixels that it goes in a second. → out/result.json, sky.webp, trail.webp
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { aberrateInPlace } from '../../src/astro/apparent.ts';
import { horizontal, observerFrame, type Site } from '../../src/astro/earth.ts';
import { NAIF } from '../../src/astro/ephemeris.ts';
import { Orbit, readOrbit, type OrbitManifest } from '../../src/astro/orbit.ts';
import { observeSatellite } from '../../src/astro/satellite.ts';
import { instant } from '../../src/astro/time.ts';
import { cross, DEG, dot, mul, mulTransposeInto, unit, type Vec3 } from '../../src/astro/vec.ts';
import { loadEphemeris, projectPath } from '../../tests/helpers.ts';

const [file = '', folder = ''] = process.argv.slice(2);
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
  CAMERA = card('INSTRUME')!,
  NAME = `${CAMERA}.${card('DATE-OBS')}`;
type Stage = readonly [reach: number, faint: number, low: number, free: readonly number[] | number];
/** What is another for the two cameras: 52 px to a degree, and 3. Lengths are in pixels. */
const ALPACA = {
  /** Half the width of a sum; the ground from and to, beyond half as much again across the trail and beyond the sum about a star. */
  r: 8, trailGround: [6, 30], starGround: [5, 16], side: 60, margin: 70,
  /** Of the search for the sky: pixels to a cell, how far from the middle, px per degree, spots, stars, how high up, cells by which a spot may miss, steps of the centre. */
  cell: 8, within: 0.5, scales: [28, 56], spots: 250, bright: 90, high: 30, miss: 4, centre: [24, 6],
  stages: [
    [40, 3.2, 40, [0, 1, 4, 5]],
    [24, 3.8, 30, [0, 1, 4, 5, 6]],
    [14, 4.5, 20, [0, 1, 2, 3, 4, 5, 6]],
    [8, 5, 12, [0, 1, 2, 3, 4, 5, 6, 7]],
    [12, 4.5, 12, [0, 1, 2, 3, 4, 5, 6, 7, 8]],
    [14, 4.5, 12, 3],
    [8, 5, 12, 4],
    [4, 5.5, 12, 5],
  ] as Stage[],
  centroid: 6, sure: 15, least: 1, spoil: 0.2,
  /** Stars that measure: from V to V, others' light within so many degrees at most, growth of the sum, full at, terms, how far from the
   *  trail, and whether half of them only tests the other half. */
  from: 2, to: 6, one: 0, near: 0.6, others: 0.03, growth: 0.06, full: 60_000, terms: 8, clear: 50, halves: true,
  /** Of the trail: a step, px; a piece, s; stars that are left out of it. */
  step: 1, piece: 1, hide: 7,
  /** A star's light is followed as far as this. */
  reach: 20,
}; // prettier-ignore
const MASCOT: typeof ALPACA = {
  r: 2.5, trailGround: [1.5, 8], starGround: [2, 7], side: 15, margin: 12,
  cell: 1, within: 0.45, scales: [4, 5], spots: 200, bright: 60, high: 50, miss: 3, centre: [52, 4],
  stages: [
    [5, 3.2, 50, [0, 1, 4, 5]],
    [4, 3.2, 35, [0, 1, 4, 5, 6]],
    [3, 3.3, 25, [0, 1, 2, 3, 4, 5, 6]],
    [3, 3.5, 15, [0, 1, 2, 3, 4, 5, 6, 7]],
    [2, 3.5, 12, [0, 1, 2, 3, 4, 5, 6, 7, 8]],
  ],
  centroid: 2.5, sure: 8, least: 0.5, spoil: 0.5,
  from: 0, to: 3.6, one: 0.7, near: 1.2, others: 0.25, growth: 0.15, full: 30_000, terms: 4, clear: 4, halves: false,
  step: 0.25, piece: 5, hide: 3.5,
  reach: 5,
}; // prettier-ignore
/** ALPACA's former detector, of 4096 × 4096: the same sky on pixels twice as large, 24 to a degree. The sums go over the same angles, as the gates were made for those. */
const FORMER: typeof ALPACA = {
  ...ALPACA,
  r: 3.7, trailGround: [2.8, 14], starGround: [2.3, 7.4], side: 34, margin: 40,
  cell: 4, scales: [20, 30],
  stages: [
    [20, 3.2, 40, [0, 1, 4, 5]],
    [12, 3.8, 30, [0, 1, 4, 5, 6]],
    [7, 4.5, 20, [0, 1, 2, 3, 4, 5, 6]],
    [5, 5, 12, [0, 1, 2, 3, 4, 5, 6, 7]],
    [6, 4.5, 12, [0, 1, 2, 3, 4, 5, 6, 7, 8]],
    [7, 4.5, 12, 3],
    [5, 5, 12, 4],
    [3, 5.5, 12, 5],
  ],
  centroid: 3.5, least: 0.6, full: 50_000, clear: 28, step: 0.5, reach: 12,
}; // prettier-ignore
const SET = CAMERA === 'MASCOT' ? MASCOT : W < 6000 ? FORMER : ALPACA,
  R = SET.r;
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

const toEnu = observerFrame(PARANAL, instant(MIDDLE)).gcrsToEnu;

interface Star {
  v: number;
  /** Right ascension and declination, degrees. */
  sky: string;
  /** B − V. */
  colour: number;
  /** In the middle of the exposure, ENU. */
  at: Vec3;
  up: number;
  /** Light of others near it, as a share of its own. */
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
  const velocity = ephemeris.chunk(instant(MIDDLE).tdbSec).state(NAIF.earth, instant(MIDDLE).tdbSec).velocity,
    years = instant(MIDDLE).ttSec / 86400 / 365.25;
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
          if (mul(toEnu, u)[2] < 0.1) continue;
          const at = lifted(mul(toEnu, aberrateInPlace([...u], velocity)));
          stars.push({ v: r[o + 7]!, sky: `${((Math.atan2(u[1], u[0]) / DEG + 360) % 360).toFixed(2)} ${(Math.asin(u[2]) / DEG).toFixed(2)}`, colour: colourOf(r[o + 8]!), at, up: Math.asin(at[2]), others: 0 });
        }
      }
  }
}
stars.sort((a, b) => a.v - b.v);
// What is so near that the camera does not part it is one star (MASCOT); whatever else is near spoils the sum or the ground beside it.
// The catalogue tells some doubles both whole and in parts, so for ALPACA a companion counts as another star, and both are left out.
{
  const near = Math.cos(SET.near * DEG),
    one = Math.cos(SET.one * DEG),
    gone = new Set<Star>();
  const flux = (v: number) => 10 ** (-0.4 * v);
  for (const a of stars) {
    if (a.v > 6.3) break;
    if (gone.has(a)) continue;
    const u = a.at;
    let own = flux(a.v),
      other = 0,
      blue = own * 10 ** (-0.4 * a.colour);
    for (const b of stars) {
      if (b === a || gone.has(b) || b.v > a.v + 6) continue;
      const w = b.at,
        c = u[0] * w[0] + u[1] * w[1] + u[2] * w[2];
      if (c < near) continue;
      if (SET.one && c > one && b.v >= a.v) {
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

// Means of cells of pixels, and the bright spots among them.
const B = SET.cell,
  cw = Math.floor(W / B),
  ch = Math.floor(H / B),
  coarse = new Float32Array(cw * ch);
for (let y = 0; y < ch * B; y++) {
  const row = Math.floor(y / B) * cw;
  for (let x = 0; x < cw * B; x++) coarse[row + Math.floor(x / B)]! += pixel(x, y) / (B * B);
}
const spots: { x: number; y: number; over: number }[] = [];
for (let y = 6; y < ch - 6; y++)
  for (let x = 6; x < cw - 6; x++) {
    // MASCOT has its name and the directions written into the corners.
    if (Math.hypot(x - cw / 2, y - ch / 2) > SET.within * ch) continue;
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
  for (const { x, y } of spots.slice(0, SET.spots))
    for (let j = -SET.miss; j <= SET.miss; j++)
      for (let i = -SET.miss; i <= SET.miss; i++) {
        const k = (y + j) * cw + x + i;
        if (i * i + j * j <= SET.miss ** 2 && k >= 0 && k < map.length) map[k] = 1;
      }
  const bright = stars.filter((s) => s.up > SET.high * DEG).slice(0, SET.bright);
  const angles = bright.map((s) => Math.PI / 2 - s.up),
    turns = bright.map((s) => Math.atan2(s.at[0], s.at[1]));
  let best = { score: 0, text: '', second: 0 };
  for (const kind of ['even', 'area'] as const)
    for (let scale = SET.scales[0]!; scale < SET.scales[1]!; scale *= 1.01) {
      const radii = angles.map((a) => ((kind === 'even' ? a : 2 * Math.sin(a / 2)) * scale) / DEG / B);
      for (const m of [1, -1])
        for (let turn = 0; turn < 360; turn += 0.5) {
          const xs = radii.map((r, i) => m * r * Math.sin(turns[i]! + turn * DEG)),
            ys = radii.map((r, i) => r * Math.cos(turns[i]! + turn * DEG));
          for (let oy = -SET.centre[0]!; oy <= SET.centre[0]!; oy += SET.centre[1]!)
            for (let ox = -SET.centre[0]!; ox <= SET.centre[0]!; ox += SET.centre[1]!) {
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
  console.log(`the sky is found: ${best.score} of ${bright.length} stars on the ${Math.min(SET.spots, spots.length)} brightest spots (${best.text})`);
}

/** The sum within `r` of a place, over the median of the ring about it, and its centre. */
function sum([cx, cy]: readonly [number, number], r: number) {
  const out = r + SET.starGround[1]!,
    x0 = Math.floor(cx - out),
    x1 = Math.ceil(cx + out),
    y0 = Math.floor(cy - out),
    y1 = Math.ceil(cy + out);
  if (x0 < 0 || y0 < 0 || x1 >= W || y1 >= H) return undefined;
  const ring: number[] = [],
    inside: [number, number, number, number][] = [];
  let peak = 0;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      // A pixel on the edge counts in part: that matters where the sum is a few pixels wide.
      const d = Math.hypot(x - cx, y - cy),
        w = Math.min(1, Math.max(0, r + 0.5 - d)),
        c = pixel(x, y);
      if (w) {
        inside.push([x, y, c, w]);
        peak = Math.max(peak, c);
      } else if (d > r + SET.starGround[0]! && d <= out) ring.push(c);
    }
  const ground = median(ring),
    spread = 1.4826 * median(ring.map((c) => Math.abs(c - ground)));
  let total = 0,
    mx = 0,
    my = 0;
  for (const [x, y, c, w] of inside) {
    total += w * (c - ground);
    mx += x * w * (c - ground);
    my += y * w * (c - ground);
  }
  return { total, x: mx / total, y: my / total, peak, error: spread * Math.sqrt(inside.length * (1 + inside.length / ring.length)) };
}
const placeOf = (s: Star) => project(lens, s.at);

/** Gauss–Newton with the derivatives by differences. */
function fit(points: { s: Star; x: number; y: number }[], free: readonly number[]) {
  const steps = [1, 1, 1e-4, 1e-4, 1e-4, 1, 1, 1, 1],
    n = free.length;
  for (let round = 0; round < 8; round++) {
    const A = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
    for (const { s, x, y } of points) {
      const at = project(lens, s.at);
      const rows = free.map((k) => {
        const moved = [...lens],
          h = steps[k]!;
        moved[k]! += h;
        const to = project(moved, s.at);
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
    const at = project(lens, s.at),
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
for (const [reach, faint, low, free] of SET.stages) {
  matched = [];
  for (const s of stars) {
    if (s.v > faint) break;
    if (s.up < low * DEG || s.others > SET.spoil) continue;
    const [cx, cy] = placeOf(s),
      m = SET.margin;
    let best = { total: -Infinity, dx: 0, dy: 0 };
    const grid = reach > 10 ? 2 : 1;
    if (!(cx > m && cy > m && cx < W - m && cy < H - m)) continue;
    for (let dy = -reach; dy <= reach; dy += grid)
      for (let dx = -reach; dx <= reach; dx += grid) {
        if (dx * dx + dy * dy > reach * reach) continue;
        const px = Math.round(cx + dx),
          py = Math.round(cy + dy),
          total = pixel(px, py) + pixel(px + 1, py) + pixel(px - 1, py) + pixel(px, py + 1) + pixel(px, py - 1);
        if (total > best.total) best = { total, dx, dy };
      }
    let { dx, dy } = best,
      good = true;
    for (let k = 0; k < 3 && good; k++) {
      const q = sum([cx + dx, cy + dy], SET.centroid);
      if (!q || !(q.total >= SET.sure * q.error)) good = false;
      else [dx, dy] = [q.x - cx, q.y - cy];
      if (Math.hypot(dx, dy) > reach + 3) good = false;
    }
    if (good) matched.push({ s, x: cx + dx, y: cy + dy });
  }
  for (let k = 0; k < 3; k++) {
    if (typeof free === 'number') fitPlate(matched, free);
    else fit(matched, free);
    const off = matched.map(({ s, x, y }) => Math.hypot(project(lens, s.at)[0] - x, project(lens, s.at)[1] - y)),
      limit = Math.max(SET.least, (typeof free === 'number' ? 5 : 3.5) * median(off));
    matched = matched.filter((_, i) => off[i]! < limit);
  }
  const off = matched.map(({ s, x, y }) => Math.hypot(project(lens, s.at)[0] - x, project(lens, s.at)[1] - y));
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
/** Without it the trail of ALPACA goes from 7 px on one side of its line to 7 px on the other, as the sky does in 120 s. */
const FOLLOWS = CAMERA === 'ALPACA';
/** How it stands, if it keeps one side to the Earth and one to where it flies: the Sun and the observer on its axes, forward, along the orbit's
 *  plane's normal (right-handed), and up from the Earth. */
function stance(tt: number, frame: ReturnType<typeof observerFrame>, toSun: Vec3, direction: Vec3) {
  const r: Vec3 = [0, 0, 0],
    v: Vec3 = [0, 0, 0];
  orbit.stateInto(tt, r, v);
  const up = unit(r),
    side = unit(cross(r, v)),
    ahead = cross(side, up);
  const on = (enu: Vec3): Vec3 => {
    const d = mulTransposeInto([0, 0, 0], frame.gcrsToEnu, enu);
    return [dot(d, ahead), dot(d, side), dot(d, up)];
  };
  return { sun: on(toSun), eye: on([-direction[0], -direction[1], -direction[2]]) };
}
function station(seconds: number) {
  const t = instant(START + seconds * 1000),
    frame = observerFrame(PARANAL, t),
    seen = observeSatellite(orbit, ephemeris.chunk(t.tdbSec), frame, t)!;
  // The camera turns with the sky: where the station is among the stars, at the place that these have in the middle of the exposure.
  const at = lifted(seen.direction),
    among = mul(toEnu, mulTransposeInto([0, 0, 0], frame.gcrsToEnu, at));
  return { at, place: project(lens, FOLLOWS ? among : at), up: Math.asin(at[2]), azimuth: horizontal(at).azimuth, phase: seen.phaseAngle, km: seen.distanceKm, daylight: seen.daylight, age: (t.ttSec - seen.published) / 3600, ...stance(t.ttSec, frame, seen.toSun, seen.direction) };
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
  return [1, colour, air, angle ** 2, colour * air, angle ** 4, angle * Math.sin(turn), angle * Math.cos(turn)].slice(0, SET.terms);
};
function calibrate(r: number) {
  const list: Measured[] = [];
  for (const s of stars) {
    if (s.v > SET.to) break;
    if (s.v < SET.from || s.up < 20 * DEG || s.others > SET.others || s.colour < -0.3 || s.colour > 1.7) continue;
    const place = placeOf(s);
    if (track.some(([x, y]) => Math.hypot(x - place[0], y - place[1]) < SET.clear)) continue;
    const q = sum(place, r);
    if (!q || q.total < 10 * q.error || q.peak > SET.full) continue;
    const { azimuth } = horizontal(s.at),
      more = sum(place, r * 1.5);
    if (!more || !(more.total > 0)) continue;
    list.push({ s, growth: 2.5 * Math.log10(more.total / q.total), zero: s.v + 2.5 * Math.log10(q.total / EXPOSURE), error: (1.0857 * q.error) / q.total, angle: Math.PI / 2 - s.up, turn: azimuth });
  }
  // A star whose sum goes on growing beside the others has something next to it that the catalogue does not tell: a beam, a dome, a planet.
  const usual = median(list.map((m) => m.growth)),
    before = list.length,
    clean = list.filter((m) => Math.abs(m.growth - usual) < SET.growth);
  list.length = 0;
  list.push(...clean);
  const learn = list.filter((_, i) => !SET.halves || i % 2 === 0),
    test = list.filter((_, i) => !SET.halves || i % 2 === 1);
  let c: number[] = [];
  const zero = (angle: number, turn: number, colour: number) => terms(angle, turn, colour).reduce((a, t, k) => a + t * c[k]!, 0);
  const rest = (m: Measured) => m.zero - zero(m.angle, m.turn, m.s.colour);
  let used = learn;
  for (let round = 0; round < 6; round++) {
    const n = SET.terms,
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

// The light that the sums miss. Of a star it is what falls beyond a circle, of the trail what falls beyond two lines, which is less: a ring
// of light outside the circle is still in part between the lines. Both come from the same picture of a star, the median of the bright ones.
const missed = (() => {
  const N = SET.reach * 2,
    curves: number[][] = [];
  for (const { s } of sky.list) {
    if (s.v > SET.to - 1.2 || s.up < 30 * DEG) continue;
    const [cx, cy] = placeOf(s),
      out = SET.reach + 2 + SET.starGround[1]! / 2,
      ring: number[] = [],
      inside: [number, number][] = [];
    if (!(cx > out + 1 && cy > out + 1 && cx < W - out - 2 && cy < H - out - 2)) continue;
    for (let y = Math.floor(cy - out); y <= cy + out; y++)
      for (let x = Math.floor(cx - out); x <= cx + out; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d < SET.reach + 0.5) inside.push([d, pixel(x, y)]);
        else if (d > SET.reach + 1.5 && d < out) ring.push(pixel(x, y));
      }
    const ground = median(ring),
      curve = Array.from({ length: N + 1 }, (_, k) => inside.reduce((a, [d, c]) => a + Math.min(1, Math.max(0, k / 2 + 0.5 - d)) * (c - ground), 0));
    curves.push(curve.map((c) => c / curve[N]!));
  }
  const circle = Array.from({ length: N + 1 }, (_, k) => median(curves.map((c) => c[k]!)));
  /** The share of a star's light within r of it, and within r of a line through it. */
  const at = (r: number) => {
    const k = Math.min(N, r * 2),
      i = Math.floor(k),
      round = circle[i]! + (k - i) * ((circle[i + 1] ?? 1) - circle[i]!);
    let line = circle[0]!;
    for (let j = 1; j <= N; j++) {
      const d = j / 2 - 0.25;
      line += (circle[j]! - circle[j - 1]!) * (d <= r ? 1 : (2 / Math.PI) * Math.asin(r / d));
    }
    return { round, line, mag: 2.5 * Math.log10(line / round) };
  };
  const a = at(R),
    b = at(1.5 * R);
  console.log(`a star's light by ${curves.length} of them: ${circle.filter((_, k) => k % (N / 10) === 0).map((c) => c.toFixed(3)).join(' ')} up to ${SET.reach} px; within ${R} px ${a.round.toFixed(3)} about it and ${a.line.toFixed(3)} beside a line: ${a.mag.toFixed(3)} mag; within ${1.5 * R} px ${b.round.toFixed(3)} and ${b.line.toFixed(3)}: ${b.mag.toFixed(3)} mag`);
  return [a.mag, b.mag] as const;
})();
{
  const off = sky.test.map(sky.rest),
    out = off.filter((x) => Math.abs(x) > 0.3).length;
  console.log(`stars of V ${SET.from}–${SET.to} over 20°: ${sky.before}, ${sky.list.length} with nothing beside them (sums half as wide again add ${sky.usual.toFixed(3)}); fitted to ${sky.used.length} of ${sky.learn.length}; the other ${off.length} are off by ${rms(off).toFixed(3)} mag r.m.s., mean ${(off.reduce((a, b) => a + b, 0) / off.length).toFixed(3)}, median size ${median(off.map(Math.abs)).toFixed(3)}, ${out} by more than 0.3`);
  const kept = sky.test.filter((m) => Math.abs(sky.rest(m)) < 0.3),
    mv = kept.reduce((a, m) => a + m.s.v, 0) / kept.length,
    slope = kept.reduce((a, m) => a + (m.s.v - mv) * sky.rest(m), 0) / kept.reduce((a, m) => a + (m.s.v - mv) ** 2, 0);
  console.log(`  without those: ${rms(kept.map(sky.rest)).toFixed(3)} mag r.m.s.; slope with V ${slope.toFixed(4)} mag per mag`);
  for (const [lo, hi] of [[0, 2], [2, 3], [3, 4], [4, 5], [5, 6]] as const) {
    const part = sky.test.filter((m) => m.s.v >= lo && m.s.v < hi).map(sky.rest);
    console.log(`  V ${lo}–${hi}: ${String(part.length).padStart(3)} stars, ${part.length ? `median ${median(part).toFixed(3)}, ${rms(part).toFixed(3)} r.m.s.` : ''}`);
  }
  for (const [lo, hi] of [[20, 30], [30, 45], [45, 60], [60, 90]] as const) {
    const part = sky.test.filter((m) => m.s.up >= lo * DEG && m.s.up < hi * DEG).map(sky.rest);
    console.log(`  up ${lo}–${hi}°: ${String(part.length).padStart(3)} stars, ${part.length ? `median ${median(part).toFixed(3)}, ${rms(part).toFixed(3)} r.m.s.` : ''}`);
  }
  for (const m of sky.test.filter((m) => Math.abs(sky.rest(m)) > 0.2)) {
    const at = placeOf(m.s);
    console.log(`    off by ${sky.rest(m).toFixed(2)}: V ${m.s.v.toFixed(2)}, B − V ${m.s.colour.toFixed(2)}, J2000 ${m.s.sky}, up ${(m.s.up / DEG).toFixed(0)}°, at ${at.map((v) => Math.round(v)).join(', ')}, ± ${m.error.toFixed(3)}, grows ${m.growth.toFixed(3)}`);
  }
  console.log(`  terms: ${sky.c().map((v) => v.toFixed(3)).join(', ')} (1, colour, air, angle², colour × air, angle⁴, east, north)`);
}

// ---- The trail ----
const SIDE = SET.side,
  ahead = 10;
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
  t += SET.step / speed;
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
  for (let s = Math.max(0, top - Math.floor(SET.centroid)); s <= Math.min(line.length - 1, top + SET.centroid); s++) {
    total += line[s]! - ground;
    first += s * (line[s]! - ground);
  }
  beside.push({ t: t + 1, off: first / total - SIDE });
}
// Then it may be too faint, and is measured where it should be.
const found = beside.length > 0,
  middleOff = found ? median(beside.map((b) => b.off)) : 0;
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
console.log(`the trail is found in ${beside.length} pieces of 2 s, beside its line by ${middleOff.toFixed(2)} px in the median (${(middleOff / SCALE).toFixed(3)}°), at most ${Math.max(0, ...beside.map((b) => Math.abs(b.off))).toFixed(1)} px: ${beside.filter((_, k) => k % 6 === 0).map((b) => `${b.t}: ${b.off.toFixed(1)}`).join(', ')}`);

// Steps with a bright star in the sum are left out; what is on the ground beside it does not move a median.
const starry = new Uint8Array(steps.length);
for (const s of stars) {
  if (s.v > SET.hide) continue;
  const [cx, cy] = placeOf(s);
  for (let k = 0; k < steps.length; k++) if (Math.hypot(steps[k]!.x - cx, steps[k]!.y - cy) < R + SET.centroid / 2) starry[k] = 1;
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
    if (d > 1.5 * R + SET.trailGround[0]! && d < 1.5 * R + SET.trailGround[1]!) ground.push(v);
  }
  return { total: total - weight * median(ground), peak };
}
interface Second {
  t: number;
  /** Of the picture's clock, s since 1970. */
  utc: number;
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
  /** Share of its steps that were left out for a star. */
  hidden: number;
  /** Pixels to a second. */
  speed: number;
  sunX: number;
  sunY: number;
  sunZ: number;
  eyeX: number;
  eyeY: number;
  eyeZ: number;
}
const seconds: Second[] = [];
const index = steps.map((_, k) => k);
// MASCOT has exposures of 8 s too.
const PIECE = EXPOSURE < 10 ? 2 : SET.piece;
for (let t = -3 * PIECE; t < EXPOSURE + 6; t += PIECE) {
  const all = index.filter((k) => steps[k]!.t >= t && steps[k]!.t < t + PIECE),
    part = all.filter((k) => !starry[k]);
  if (part.length < 8) continue;
  const q = station(t + PIECE / 2),
    angle = Math.PI / 2 - q.up;
  const sums = part.map((k) => across(steps[k]!, R)),
    speed = median(part.map((k) => steps[k]!.speed)),
    rate = median(sums.map((s) => s.total)) * speed,
    broad = median(part.map((k) => across(steps[k]!, R * 1.5).total)) * speed,
    spread = (1.4826 * median(sums.map((s) => Math.abs(s.total - rate / speed))) * 1.2533) / Math.sqrt(part.length / 3);
  const v = sky.zero(angle, q.azimuth, SUN_COLOUR) - 2.5 * Math.log10(rate) + missed[0],
    w = wide.zero(angle, q.azimuth, SUN_COLOUR) - 2.5 * Math.log10(broad) + missed[1];
  seconds.push({
    t: t + PIECE / 2, utc: START / 1000 + t + PIECE / 2, phase: q.phase / DEG, km: q.km, up: q.up / DEG, daylight: q.daylight, v, wide: w,
    error: (1.0857 * spread * speed) / rate, at1000: v - 5 * Math.log10(q.km / 1000),
    line2005: -1.9506 + 0.4215 * q.phase, peak: Math.max(...sums.map((s) => s.peak)),
    hidden: 1 - part.length / all.length, speed, sunX: q.sun[0], sunY: q.sun[1], sunZ: q.sun[2], eyeX: q.eye[0], eyeY: q.eye[1], eyeZ: q.eye[2],
  }); // prettier-ignore
}

const edges: Record<string, { off: number; wrong: number; of: number }> = {};
// The shutter: where the trail begins and ends, if the station was sunlit then.
for (const [name, edge, sign] of [['opens', 0, 1], ['closes', EXPOSURE, -1]] as const) {
  if (!(station(edge).daylight > 4) || station(edge).up < 15 * DEG) continue;
  const level = (from: number, to: number) => median(steps.filter((p) => p.t >= Math.min(from, to) && p.t < Math.max(from, to)).map((p) => across(p, R).total));
  const inside = EXPOSURE < 20 ? level(0.35 * EXPOSURE, 0.65 * EXPOSURE) : level(edge + sign * 6, edge + sign * 9),
    outside = level(edge - sign * 6, edge - sign * 9);
  // The place of the step that parts what is brighter than half from what is not with the fewest exceptions.
  const near = steps.filter((p) => Math.abs(p.t - edge) < 6).map((p) => ({ t: p.t, on: across(p, R).total > (inside + outside) / 2 }));
  let best = { wrong: Infinity, t: NaN };
  for (const { t } of near) {
    const wrong = near.filter((p) => p.on !== (p.t - t) * sign >= 0).length;
    if (wrong < best.wrong) best = { wrong, t };
  }
  if (Number.isFinite(best.t)) edges[name] = { off: round(best.t - edge, 3), wrong: best.wrong, of: near.length };
  console.log(`the shutter ${name} ${(best.t - edge).toFixed(3)} s from where the picture's clock puts it (${best.wrong} steps of ${near.length} do not fit; inside ${inside.toFixed(0)}, outside ${outside.toFixed(0)} counts per px; row ${Math.round(station(best.t).place[1])}, ${near.length ? (near.length / 12).toFixed(0) : 0} steps/s)`);
}

const lit = seconds.filter((q) => q.daylight > 1.5 && q.t > 0 && q.t < EXPOSURE && q.up > 20 && Number.isFinite(q.v));
console.log(`peak: ${lit.filter((q) => q.peak > SET.full).length} of ${lit.length} pieces over ${SET.full}, the highest ${Math.round(Math.max(0, ...lit.map((q) => q.peak)))}`);
const change = lit.map((q) => q.wide - q.v);
console.log(`sums half as wide again change it by ${median(change).toFixed(3)} mag in the median, at most ${Math.max(0, ...change.map(Math.abs)).toFixed(3)}`);
const spoilt = lit.filter((q) => Math.abs(q.wide - q.v - median(change)) > SET.growth);
console.log(`  ${spoilt.length} pieces with something beside them, by the rule for the stars: ${spoilt.map((q) => q.t).join(', ')}`);
const tone = (b: number) => median(lit.map((q) => sky.zero(Math.PI / 2 - q.up * DEG, 0, b) - sky.zero(Math.PI / 2 - q.up * DEG, 0, SUN_COLOUR)));
console.log(`if its B − V were 0.3 less: ${tone(SUN_COLOUR - 0.3).toFixed(3)} mag; 0.3 more: ${tone(SUN_COLOUR + 0.3).toFixed(3)}`);
console.log('    t     phase     km    up  daylight      V    ±     at 1000 km   2005   peak');
for (const q of seconds)
  if (PIECE > 1 || Math.floor(q.t) % 5 === 0 || (q.daylight < 6 && q.daylight > -2 && Math.floor(q.t) % 2 === 0) || q.t < 2 || q.t > EXPOSURE - 2)
    console.log(`${q.t.toFixed(1).padStart(6)}  ${q.phase.toFixed(1).padStart(6)}  ${q.km.toFixed(0).padStart(5)}  ${q.up.toFixed(1)}  ${q.daylight.toFixed(1).padStart(6)}  ${q.v.toFixed(2).padStart(7)}  ${q.error.toFixed(2)}  ${q.at1000.toFixed(2).padStart(7)}  ${q.line2005.toFixed(2).padStart(9)}  ${q.peak.toFixed(0).padStart(6)}`);

// ---- What is kept ----
/** Of held-out stars: how many, their mean, their scatter, all of it told also without those off by more than 0.3 mag. */
const spread = (part: Measured[]) => {
  const off = part.map(sky.rest),
    kept = off.filter((x) => Math.abs(x) < 0.3);
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
  return part.length ? { n: part.length, mean: round(mean(off), 4), rms: round(rms(off), 4), far: off.length - kept.length, median: round(median(off), 4) } : { n: 0 };
};
const slope = (() => {
  const kept = sky.test.filter((m) => Math.abs(sky.rest(m)) < 0.3),
    mv = kept.reduce((a, m) => a + m.s.v, 0) / kept.length,
    sxx = kept.reduce((a, m) => a + (m.s.v - mv) ** 2, 0);
  return { value: round(kept.reduce((a, m) => a + (m.s.v - mv) * sky.rest(m), 0) / sxx, 4), error: round(rms(kept.map(sky.rest)) / Math.sqrt(sxx), 4) };
})();
const beyond = track.filter((_, k) => k % 20 === 0);
const close = sky.test.filter((m) => {
  const p = placeOf(m.s);
  return beyond.some(([x, y]) => Math.hypot(x - p[0], y - p[1]) < 15 * SCALE);
});
mkdirSync('lab/iss-light/out', { recursive: true });
const out = 'lab/iss-light/out/',
  tidy = (k: string, v: number) => round(v, k === 'utc' ? 2 : /^(sun|eye)/.test(k) ? 4 : 3);
writeFileSync(
  `${out}result.json`,
  JSON.stringify({
    name: NAME, camera: CAMERA, start: START, exposure: EXPOSURE, width: W, scale: round(SCALE, 3), dark: card('SQM_ZEN'), filter: card('FILTER'),
    found, age: round(station(EXPOSURE / 2).age, 1),
    place: { off: round(middleOff / SCALE, 4), pieces: beside.length, drift: round((drift[1] * EXPOSURE) / SCALE, 4) }, edges,
    stars: { full: SET.full, all: sky.before, clean: sky.list.length, fitted: sky.used.length, held: spread(sky.test), near: spread(close), slope, growth: round(sky.usual, 4), missed: missed.map((v) => round(v, 4)) },
    /** At the heights 30° and 60° against the zenith, for a star of the Sun's colour: the air and the lens together. */
    lost: [30, 60].map((h) => round(sky.zero(0, 0, SUN_COLOUR) - (sky.zero((90 - h) * DEG, 0, SUN_COLOUR) + sky.zero((90 - h) * DEG, Math.PI, SUN_COLOUR)) / 2, 3)),
    colour: [-0.3, 0.3].map((d) => round(tone(SUN_COLOUR + d), 3)),
    zero: sky.c().map((v) => round(v, 4)), lens: lens.map((v) => Number(v.toPrecision(9))), matched: matched.length,
    seconds: seconds.map((q) => Object.fromEntries(Object.entries(q).map(([k, v]) => [k, Number.isFinite(v) ? tidy(k, v) : null]))),
  }),
); // prettier-ignore

// ---- To look at ----
const shades = (values: Float32Array | number[], lo: number, hi: number) =>
  Uint8Array.from(values, (v) => (Number.isNaN(v) ? 0 : 255 * Math.sqrt(Math.min(1, Math.max(0, (v - lo) / (hi - lo))))));
const sorted = [...coarse].sort((a, b) => a - b);
const whole = shades(coarse, sorted[Math.floor(sorted.length * 0.1)]!, sorted[Math.floor(sorted.length * 0.997)]!);
// Where the way says the trail is, a dot each 5 s, and the stars of the lens.
for (let t = 0; t <= EXPOSURE; t += 5) {
  const [x, y] = station(t).place,
    k = Math.round(y / B) * cw + Math.round(x / B);
  for (const d of CAMERA === 'MASCOT' ? [] : [-3 * cw, 3 * cw, -3, 3]) if (k + d >= 0 && k + d < whole.length) whole[k + d] = 255;
}
await sharp(whole, { raw: { width: cw, height: ch, channels: 1 } }).webp({ quality: 60 }).toFile(`${out}sky.webp`);
// The trail made straight: time to the right, a column for 4 steps.
const columns = Math.floor(steps.length / 4),
  strip: number[] = [];
for (let s = 0; s <= 2 * SIDE; s++) for (let c = 0; c < columns; c++) strip.push(median([0, 1, 2, 3].map((k) => steps[4 * c + k]!.across[s]!)));
const ordered = strip.filter((v) => !Number.isNaN(v)).sort((a, b) => a - b);
if (columns > 0 && columns < 16_000 && ordered.length)
  await sharp(shades(strip, ordered[Math.floor(ordered.length * 0.05)]!, ordered[Math.floor(ordered.length * 0.995)]!), { raw: { width: columns, height: 2 * SIDE + 1, channels: 1 } })
    .webp({ quality: 60 })
    .toFile(`${out}trail.webp`);
