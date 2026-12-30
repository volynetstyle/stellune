// Every star of Gaia DR4 that the survey does not draw, as light: public/data/milkyway.avif, and the light of the survey's own
// levels, for the views that do not draw them: public/data/starlight.avif.
//
//   bash tools/harvest-gaia.sh light 1 1                          (or in parts, on several machines)
//   node --max-old-space-size=8192 --experimental-transform-types tools/build-milkyway.mts --light <directory> [--duckdb <program>]
//
// The harvest reads all 2,000,033,276 sources. Of the 1,998,085,310 with G ≥ 11.5 it keeps, for every HEALPix cell of 3.4′ and
// band of G, their number, their light in V and their colour, both made from G and BP−RP by the medians of 886,667 stars whose
// spectra Gaia took. Nothing is calibrated afterwards: 1 S10 is one star of V = 10 to a square degree.
//
// Each star is spread over the width that holds CROWD stars of its brightness (tools/sky-light.mts), so that the picture
// shows no blurred stars, and no light is lost.
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { pixelCentre, pixelOf } from '../src/astro/healpix.ts';
import { ICRS_TO_GALACTIC } from '../src/astro/sky.ts';
import { readRecords, RECORD, tilePath, type SurveyManifest } from '../src/astro/survey.ts';
import { dot, type Vec3 } from '../src/astro/vec.ts';
import { LEVEL_LIGHT, STARLIGHT } from '../src/render/milkyWayMap.ts';
import { toAvif } from './avif.mts';
import { CELLS, crowdWidths, LightMap, rowArea } from './sky-light.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const dir = arg('--light'),
  duckdb = arg('--duckdb') ?? 'duckdb';
if (!dir) throw Error('Usage: build-milkyway.mts --light <directory of light-N.parquet> [--duckdb <program>]');
const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
  .filter((f) => /light-\d+\.parquet$/.test(f))
  .map((f) => join(dir, f).replaceAll('\\', '/'));
const N = 12 * 4 ** CELLS,
  BANDS = 12,
  EXPECTED = 1998085310;
const from = `read_parquet([${files.map((f) => `'${f}'`).join(', ')}])`;

/** The rows of one band: cell, sources, light and light × mired, summed into arrays by cell. */
async function band(b: number) {
  const n = new Float32Array(N),
    light = new Float32Array(N),
    red = new Float32Array(N);
  const child = spawn(duckdb, ['-csv', '-noheader', '-c', `SELECT cell, n, round(v * 1e9)::BIGINT, round(vm * 1e7)::BIGINT FROM ${from} WHERE band = ${b}`], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const row = [0, 0, 0, 0];
  let field = 0,
    value = 0,
    digits = 0;
  for await (const part of child.stdout as AsyncIterable<Buffer>)
    for (let i = 0; i < part.length; i++) {
      const c = part[i]!;
      if (c >= 48 && c < 58) {
        value = value * 10 + c - 48;
        digits++;
      } else if (c === 44 || c === 10) {
        if (!digits) throw Error('A row without a number');
        row[field++] = value;
        value = digits = 0;
        if (c === 10) {
          if (field !== 4) throw Error(`A row of ${field} fields`);
          const cell = row[0]!;
          n[cell]! += row[1]!;
          light[cell]! += row[2]! * 1e-9;
          red[cell]! += row[3]! * 1e-7;
          field = 0;
        }
      }
    }
  const code = await new Promise((done) => (child.exitCode === null ? child.on('close', done) : done(child.exitCode)));
  if (code) throw Error(`duckdb: ${code}`);
  return { n, light, red };
}

const total = (a: Float32Array) => a.reduce((s, x) => s + x, 0);
const SKY = (4 * Math.PI * 180 ** 2) / Math.PI ** 2;

// ---------------------------------------------------------------- the stars that are never drawn
const { width: W, height: H } = STARLIGHT;
const heaps = Array.from({ length: 8 }, () => [new Float32Array(N), new Float32Array(N)] as const);
let sources = 0,
  whole = 0;
for (let b = 0; b < BANDS; b++) {
  const { n, light, red } = await band(b);
  const count = total(n),
    sum = total(light);
  sources += count;
  whole += sum;
  const width = crowdWidths(n);
  let mean = 0;
  for (let cell = 0; cell < N; cell++) {
    if (!n[cell]) continue;
    const sigma = width(cell),
      [k, share] = LightMap.between(sigma, H);
    mean += sigma * light[cell]!;
    heaps[k]![0][cell]! += (1 - share) * light[cell]!;
    heaps[k]![1][cell]! += (1 - share) * red[cell]!;
    heaps[k + 1]![0][cell]! += share * light[cell]!;
    heaps[k + 1]![1][cell]! += share * red[cell]!;
  }
  console.log(`band ${b}: ${count} sources, ${(sum / SKY).toFixed(3)} S10, spread over ${(((mean / sum) * 180 * 60) / Math.PI).toFixed(1)}′`);
}
if (sources !== EXPECTED) throw Error(`${sources} sources, not ${EXPECTED}`);
const map = new LightMap(W, H);
// Each cell in 16 parts: 0.86′ apart, against pixels of 5.3′.
for (let cell = 0; cell < N; cell++)
  for (let part = 0; part < 16; part++) {
    let at = -1;
    for (let k = 0; k < heaps.length; k++) {
      const light = heaps[k]![0][cell]!;
      if (!light) continue;
      if (at < 0) at = map.pixel(pixelCentre(CELLS + 2, cell * 16 + part));
      map.add(at, k, light / 16, heaps[k]![1][cell]! / 16);
    }
  }
const faint = map.finish();

// ---------------------------------------------------------------- the survey's levels
const sky = `${root}public/data/sky/`;
const survey = JSON.parse(readFileSync(`${sky}stars.json`, 'utf8')) as SurveyManifest;
const levels = survey.levels.map(({ order, tiles }, k) => {
  const stars: { u: Vec3; light: number; red: number }[] = [];
  for (const [pixel, , count] of tiles) {
    const bytes = readFileSync(sky + tilePath(order, pixel));
    const r = readRecords(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, count);
    for (let o = 0; o < r.length; o += RECORD) {
      const light = 10 ** (-0.4 * (r[o + 7]! - 10));
      stars.push({ u: [r[o]!, r[o + 1]!, r[o + 2]!], light, red: (light * 1e6) / r[o + 8]! });
    }
  }
  const counts = new Float32Array(N);
  for (const s of stars) counts[pixelOf(CELLS, s.u)]! += 1;
  const width = crowdWidths(counts),
    picture = new LightMap(LEVEL_LIGHT.width, LEVEL_LIGHT.height);
  for (const s of stars) {
    const [n, share] = LightMap.between(width(pixelOf(CELLS, s.u)), LEVEL_LIGHT.height),
      at = picture.pixel(s.u);
    picture.add(at, n, (1 - share) * s.light, (1 - share) * s.red);
    if (share) picture.add(at, n + 1, share * s.light, share * s.red);
  }
  const light = stars.reduce((x, s) => x + s.light, 0),
    red = stars.reduce((x, s) => x + s.red, 0);
  console.log(`level ${k}: ${stars.length} stars, ${(light / SKY).toFixed(3)} S10, ${(red / light).toFixed(1)} mired`);
  return { ...picture.finish(), stars };
});

// ---------------------------------------------------------------- the pictures
const code = (s10: number, { floor, decades }: { floor: number; decades: number }) =>
  Math.max(0, Math.min(255, Math.round((255 * Math.log10(Math.max(s10, 1e-9) / floor)) / decades)));
const back = (c: number, { floor, decades }: { floor: number; decades: number }) => floor * 10 ** ((decades * c) / 255);
const least = (a: Float32Array) => a.reduce((x, y) => Math.min(x, y), Infinity),
  most = (a: Float32Array) => a.reduce((x, y) => Math.max(x, y), 0);
console.log(`map: ${least(faint.light).toFixed(2)} to ${most(faint.light).toFixed(0)} S10, ${least(faint.colour).toFixed(0)} to ${most(faint.colour).toFixed(0)} mired`);
const rgba = Buffer.alloc(W * H * 4, 255),
  [cool, warm] = STARLIGHT.cool;
for (let i = 0; i < W * H; i++) {
  rgba[4 * i] = code(faint.light[i]!, STARLIGHT);
  rgba[4 * i + 1] = Math.max(0, Math.min(255, Math.round((255 * (faint.colour[i]! / 100 - cool)) / (warm - cool))));
}
const w = LEVEL_LIGHT.width,
  h = LEVEL_LIGHT.height,
  strip = Buffer.alloc(w * h * 4 * 4, 255);
for (let k = 1; k < 5; k++) {
  const { light } = levels[k]!;
  console.log(`level ${k}: ${least(light).toFixed(2)} to ${most(light).toFixed(1)} S10`);
  for (let i = 0; i < w * h; i++) strip.fill(code(light[i]!, LEVEL_LIGHT), ((k - 1) * w * h + i) * 4, ((k - 1) * w * h + i) * 4 + 3);
}
const sum = (light: ArrayLike<number>, W: number, H: number) => {
  let s = 0;
  for (let y = 0; y < H; y++) {
    const area = rowArea(y, W, H);
    for (let x = 0; x < W; x++) s += light[y * W + x]! * area;
  }
  return s;
};
const decoded = async (file: Uint8Array) => new Uint8Array(await sharp(file).ensureAlpha().raw().toBuffer());
for (const quality of (arg('--quality') ?? '80').split(',').map(Number)) {
  const file = await toAvif(rgba, W, H, { quality });
  const again = await decoded(file);
  let square = 0, worst = 0, red = 0;
  const light = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    light[i] = back(again[4 * i]!, STARLIGHT);
    const e = light[i]! / Math.max(faint.light[i]!, STARLIGHT.floor) - 1;
    square += e * e;
    worst = Math.max(worst, Math.abs(e));
    red += (again[4 * i + 1]! - rgba[4 * i + 1]!) ** 2;
  }
  console.log(
    `quality ${quality}: ${(file.length / 1e6).toFixed(2)} MB, ${(100 * Math.sqrt(square / W / H)).toFixed(2)} % RMS in S10, at most ${(100 * worst).toFixed(0)} %, ${Math.sqrt(red / W / H).toFixed(2)} codes in colour; all the light ${(sum(light, W, H) / whole).toFixed(5)} of the stars'`,
  );
  writeFileSync(`${root}public/data/milkyway.avif`, file);
}
{
  const file = await toAvif(strip, w, 4 * h, { quality: 90 });
  const again = await decoded(file);
  for (let k = 1; k < 5; k++) {
    const light = Float32Array.from({ length: w * h }, (_, i) => back(again[4 * ((k - 1) * w * h + i)]!, LEVEL_LIGHT));
    console.log(`level ${k}: all the light ${(sum(light, w, h) / levels[k]!.stars.reduce((x, s) => x + s.light, 0)).toFixed(5)} of the stars'`);
  }
  console.log(`levels: ${(file.length / 1e6).toFixed(3)} MB`);
  writeFileSync(`${root}public/data/starlight.avif`, file);
}

// ---------------------------------------------------------------- by latitude, as the tables of integrated starlight are given
if (process.argv.includes('--tables')) {
  const old = await decoded(readFileSync(`${root}.tmp-old-milkyway.avif`));
  const step = 10;
  console.log('|b|      V<6    6-8    8-9  9-10.5  -G11.5  fainter   all   all V>6   the old map');
  const latitude = (u: Vec3) => (Math.asin(dot(ICRS_TO_GALACTIC[2], u)) * 180) / Math.PI;
  for (const [from, to] of [[-90, 90], [-5, 5], ...Array.from({ length: 18 }, (_, i) => [i * step - 90, (i + 1) * step - 90])] as [number, number][]) {
    const area = SKY * 0.5 * (Math.sin((to * Math.PI) / 180) - Math.sin((from * Math.PI) / 180));
    const own = levels.map(({ stars }) => stars.reduce((s, x) => { const b = latitude(x.u); return b >= from && b < to ? s + x.light : s; }, 0) / area);
    let rest = 0, before = 0;
    for (let y = 0; y < H; y++) {
      const b = 90 - ((y + 0.5) / H) * 180;
      if (b < from || b >= to) continue;
      for (let x = 0; x < W; x++) {
        rest += (faint.light[y * W + x]! * rowArea(y, W, H)) / area;
        before += (10 ** (1 + (2.7 * old[4 * (y * W + x)]!) / 255) * rowArea(y, W, H)) / area;
      }
    }
    const all = own.reduce((a, b) => a + b, rest);
    console.log(`${String(from).padStart(3)}…${String(to).padEnd(3)} ${[...own, rest, all, all - own[0]!, before].map((x) => x.toFixed(1).padStart(7)).join('')}`);
  }
  // What an observer at 40°40′ N has within 10° of the zenith, the mean of a year: Masana et al. (2021), table 4, 75 nW m⁻² sr⁻¹ = 67.9 S10.
  const zenith = (u: Vec3) => {
    const z = u[2], lat = (40.6667 * Math.PI) / 180, c = (Math.cos((10 * Math.PI) / 180) - Math.sin(lat) * z) / (Math.cos(lat) * Math.sqrt(1 - z * z));
    return c >= 1 ? 0 : c <= -1 ? 1 : Math.acos(c) / Math.PI;
  };
  const cap = (SKY * (1 - Math.cos((10 * Math.PI) / 180))) / 2,
    over = [...levels.map(({ stars }) => stars.reduce((s, x) => s + x.light * zenith(x.u), 0) / cap), 0];
  // GAMBONS' own first pixel, l = 45°, b = 0.149°, 55′ across: 57.2 S10 with the light that dust scatters.
  let there = 0, size = 0;
  const near = (g: Vec3) => Math.hypot(g[0] - Math.SQRT1_2, g[1] - Math.SQRT1_2, g[2] - 0.0026) < (0.13 * Math.PI) / 180;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const l = (0.5 - (x + 0.5) / W) * 2 * Math.PI, b = (0.5 - (y + 0.5) / H) * Math.PI, a = rowArea(y, W, H);
      const g: Vec3 = [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)], M = ICRS_TO_GALACTIC;
      over[5]! += (faint.light[y * W + x]! * a * zenith([0, 1, 2].map((k) => M[0]![k]! * g[0] + M[1]![k]! * g[1] + M[2]![k]! * g[2]) as Vec3)) / cap;
      if (near(g)) { there += faint.light[y * W + x]! * a; size += a; }
    }
  console.log('zenith at 40°40′ N, S10: ' + over.map((x) => x.toFixed(1)).join(' + ') + ' = ' + over.reduce((a, b) => a + b, 0).toFixed(1) + '; l = 45, b = 0.149, fainter: ' + (there / size).toFixed(1));
  console.log('l by 10°, |b| < 2.5: fainter than G 11.5, and all of V > 6');
  const cells = Array.from({ length: 36 }, () => [0, 0, 0]);
  for (let y = 0; y < H; y++) {
    const b = 90 - ((y + 0.5) / H) * 180;
    if (Math.abs(b) < 2.5) for (let x = 0; x < W; x++) {
      const l = ((0.5 - (x + 0.5) / W) * 360 + 360) % 360, c = cells[Math.floor(l / 10)]!, a = rowArea(y, W, H);
      c[0]! += faint.light[y * W + x]! * a;
      c[2]! += a;
    }
  }
  levels.forEach(({ stars }, k) => k && stars.forEach((s) => {
    const b = latitude(s.u);
    if (Math.abs(b) >= 2.5) return;
    const l = ((Math.atan2(dot(ICRS_TO_GALACTIC[1], s.u), dot(ICRS_TO_GALACTIC[0], s.u)) * 180) / Math.PI + 360) % 360;
    cells[Math.floor(l / 10)]![1]! += s.light;
  }));
  console.log(cells.map((c, i) => `${i * 10}: ${(c[0]! / c[2]!).toFixed(0)} ${((c[0]! + c[1]!) / c[2]!).toFixed(0)}`).join('  '));
  // Pictures to look at: the logarithm of the light, the same scale for the old map and the new one.
  const view = (light: (i: number) => number) => Buffer.from(Uint8Array.from({ length: W * H }, (_, i) => Math.max(0, Math.min(255, 85 * Math.log10(light(i) / 3)))));
  await sharp(view((i) => faint.light[i]!), { raw: { width: W, height: H, channels: 1 } }).png().toFile(`${root}new.png`);
  await sharp(view((i) => 10 ** (1 + (2.7 * old[4 * i]!) / 255)), { raw: { width: W, height: H, channels: 1 } }).png().toFile(`${root}old.png`);
  await sharp(strip, { raw: { width: w, height: 4 * h, channels: 4 } }).png().toFile(`${root}levels.png`);
}
