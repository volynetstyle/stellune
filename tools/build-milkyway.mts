// Every star of Gaia DR4 that the survey does not draw, as light: public/data/milkyway.avif, and the light of the survey's own
// levels, for the views that do not draw them, by catalogue: public/data/starlight-hyg.avif and starlight-gaia.avif.
//
//   bash tools/harvest-gaia.sh light 1 1                          (or in parts, on several machines)
//   node --max-old-space-size=8192 --experimental-transform-types tools/build-milkyway.mts --light <directory> [--duckdb <program>] [--quality 95]
//
// The harvest reads all 2,000,033,276 sources. Of the 1,998,085,310 with G ≥ 11.5 it keeps, for every HEALPix cell of 3.4′ and
// band of G, their number, their light in V and their colour, both made from G and BP−RP by the medians of 886,667 stars whose
// spectra Gaia took. Nothing is calibrated afterwards: 1 S10 is one star of V = 10 to a square degree.
//
// Each star is spread over the width that holds CROWD stars of its brightness (tools/sky-light.mts), so that the picture
// shows no blurred stars, and no light is lost.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pixelCentre, pixelOf } from '../src/astro/healpix.ts';
import { CATALOGUES, RECORD } from '../src/astro/survey.ts';
import type { Vec3 } from '../src/astro/vec.ts';
import { LEVEL_LIGHT, levelS10, STARLIGHT } from '../src/render/milkyWayMap.ts';
import { fromAvif, toAvif } from './avif.mts';
import { duck, filesOf } from './duckdb.mts';
import { readSurvey } from './survey.mts';
import { CELLS, crowdWidths, LightMap, rowArea } from './sky-light.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const dir = arg('--light'),
  duckdb = arg('--duckdb') ?? 'duckdb';
if (!dir) throw Error('Usage: build-milkyway.mts --light <directory of light-N.parquet> [--duckdb <program>]');
const N = 12 * 4 ** CELLS,
  BANDS = 12,
  EXPECTED = 1998085310;
const from = `read_parquet(${filesOf(dir, 'light')})`;

/** The rows of one band: cell, sources, light and light × mired, summed into arrays by cell. */
async function band(b: number) {
  const n = new Float32Array(N),
    light = new Float32Array(N),
    red = new Float32Array(N);
  const { stdout, done } = duck(
    duckdb,
    `SELECT cell, n, round(v * 1e9)::BIGINT, round(vm * 1e7)::BIGINT FROM ${from} WHERE band = ${b}`,
  );
  const row = [0, 0, 0, 0];
  let field = 0,
    value = 0,
    digits = 0;
  for await (const part of stdout as AsyncIterable<Buffer>)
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
  await done;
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
  console.log(
    `band ${b}: ${count} sources, ${(sum / SKY).toFixed(3)} S10, spread over ${(((mean / sum) * 180 * 60) / Math.PI).toFixed(1)}′`,
  );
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
const survey = readSurvey(`${root}public/data/sky/`);
const levels = survey.manifests[0]!.levels.map((_, k) => {
  const stars: { u: Vec3; light: number; red: number; from: 'hyg' | 'gaia' }[] = [];
  for (const tile of survey.tiles) {
    if (tile.level !== k) continue;
    const r = survey.records(tile);
    for (let o = 0; o < r.length; o += RECORD) {
      const light = 10 ** (-0.4 * (r[o + 7]! - 10));
      stars.push({ u: [r[o]!, r[o + 1]!, r[o + 2]!], light, red: (light * 1e6) / r[o + 8]!, from: tile.catalogue });
    }
  }
  // Both catalogues are spread alike, by all the stars there, so that their sum is as smooth as if they were one.
  const counts = new Float32Array(N);
  for (const s of stars) counts[pixelOf(CELLS, s.u)]! += 1;
  const width = crowdWidths(counts);
  const light = stars.reduce((x, s) => x + s.light, 0),
    red = stars.reduce((x, s) => x + s.red, 0);
  console.log(`level ${k}: ${stars.length} stars, ${(light / SKY).toFixed(3)} S10, ${(red / light).toFixed(1)} mired`);
  const spread = (from: 'hyg' | 'gaia') => {
    const picture = new LightMap(LEVEL_LIGHT.width, LEVEL_LIGHT.height);
    let whole = 0;
    for (const s of stars) {
      if (s.from !== from) continue;
      whole += s.light;
      const [n, share] = LightMap.between(width(pixelOf(CELLS, s.u)), LEVEL_LIGHT.height),
        at = picture.pixel(s.u);
      picture.add(at, n, (1 - share) * s.light, (1 - share) * s.red);
      if (share) picture.add(at, n + 1, share * s.light, share * s.red);
    }
    return { light: k ? picture.finish().light : new Float32Array(0), whole };
  };
  return { hyg: spread('hyg'), gaia: spread('gaia') };
});

// ---------------------------------------------------------------- the pictures
const code = (s10: number, { floor, decades }: { floor: number; decades: number }) =>
  Math.max(0, Math.min(255, Math.round((255 * Math.log10(Math.max(s10, 1e-9) / floor)) / decades)));
const back = (c: number, { floor, decades }: { floor: number; decades: number }) => floor * 10 ** ((decades * c) / 255);
const least = (a: Float32Array) => a.reduce((x, y) => Math.min(x, y), Infinity),
  most = (a: Float32Array) => a.reduce((x, y) => Math.max(x, y), 0);
console.log(
  `map: ${least(faint.light).toFixed(2)} to ${most(faint.light).toFixed(0)} S10, ${least(faint.colour).toFixed(0)} to ${most(faint.colour).toFixed(0)} mired`,
);
const rgba = Buffer.alloc(W * H * 4, 255),
  [cool, warm] = STARLIGHT.cool;
for (let i = 0; i < W * H; i++) {
  rgba[4 * i] = code(faint.light[i]!, STARLIGHT);
  rgba[4 * i + 1] = Math.max(0, Math.min(255, Math.round((255 * (faint.colour[i]! / 100 - cool)) / (warm - cool))));
}
const sum = (light: ArrayLike<number>, W: number, H: number) => {
  let s = 0;
  for (let y = 0; y < H; y++) {
    const area = rowArea(y, W, H);
    for (let x = 0; x < W; x++) s += light[y * W + x]! * area;
  }
  return s;
};
const decoded = async (file: Uint8Array) => (await fromAvif(file)).data;
for (const quality of (arg('--quality') ?? '95').split(',').map(Number)) {
  const file = await toAvif(rgba, W, H, { quality });
  const again = await decoded(file);
  let square = 0,
    worst = 0,
    red = 0;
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
const { width: w, height: h } = LEVEL_LIGHT;
for (const from of CATALOGUES) {
  const strip = Buffer.alloc(w * h * 4 * 4, 255),
    law = { floor: LEVEL_LIGHT.floor[from], decades: LEVEL_LIGHT.decades[from] };
  for (let k = 1; k < 5; k++) {
    const { light } = levels[k]![from];
    console.log(`${from}, level ${k}: ${least(light).toFixed(3)} to ${most(light).toFixed(2)} S10`);
    for (let i = 0; i < w * h; i++)
      strip.fill(code(light[i]!, law), ((k - 1) * w * h + i) * 4, ((k - 1) * w * h + i) * 4 + 3);
  }
  const file = await toAvif(strip, w, 4 * h, { quality: 90 });
  const again = await decoded(file);
  for (let k = 1; k < 5; k++) {
    const light = Float32Array.from({ length: w * h }, (_, i) => levelS10(again[4 * ((k - 1) * w * h + i)]!, from));
    console.log(
      `${from}, level ${k}: ${(sum(light, w, h) / SKY).toFixed(3)} S10, of the stars' ${(levels[k]![from].whole / SKY).toFixed(3)}`,
    );
  }
  console.log(`${from}: ${(file.length / 1e6).toFixed(3)} MB`);
  writeFileSync(`${root}public/data/starlight-${from}.avif`, file);
}
