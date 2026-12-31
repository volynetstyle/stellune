// HYG v3.8 + Gaia DR4 (G < 11.5) → public/data/sky: Stellune's one star survey (src/astro/survey.ts). Every star is
// one record however many catalogues list it, and the whole record is from one of them: a star of HYG that Gaia measured
// well is Gaia's and keeps its names and numbers, the bright, fast and unresolved ones stay HYG's, and every other source
// is a star of its own. No file has values of both, for HYG is CC BY-SA 4.0 and Gaia CC BY-NC 3.0 IGO.
//
//   bash tools/harvest-gaia.sh light 1 1 && bash tools/harvest-gaia.sh spectra 1 1      (or in parts, on several machines)
//   node --max-old-space-size=8192 --experimental-strip-types tools/build-sky.mts --hyg <hyg_v38.csv.gz> --gaia <directory>
//     [--duckdb <program>]
//
// The directory holds what the harvest took from Gaia DR4: stars-N.parquet, every source with G < 15, of which 1,947,966 have
// G < 11.5, and spectra-N.parquet, V and B by the sources' own spectra. The fainter sources are only looked at for
// the stars of HYG that are as faint.
//
// No star is there twice. A source without a proper motion is where it was seen in J2017.5, and is compared with
// the star of HYG there. Where HYG has the light of a pair in one star and the companion is a star of its own, the first
// is taken from Gaia too.
//
// Writes:
//   sky/hyg.json, sky/gaia.json, sky/{hyg,gaia}/L{level}/{pixel}.bin, sky/sources/{hyg,gaia}/L{level}/{pixel}.bin
//                          the survey: levels of magnitude bands, HEALPix tiles of GPU records by catalogue, and of the
//                          stars' Gaia identities, in the same rows;
//   tools/data/sky/star-ids.json
//                          { source, count, stars: [id, proper name, Bayer letter, Flamsteed number, constellation,
//                          Gliese–Jahreiss, GCVS variable or "="], systems: [label, id…] } for the HYG stars with any
//                          of those; systems group the components HYG links under one Gliese base;
//   sky/star-numbers.bin   u32 'SNUM', u32 version 2, u32 count of HIP, HD and HR numbers, then for each catalogue
//                          its [u32 number, u32 id] pairs sorted by number.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { astrometry, colourTemperature, EPOCH_YEARS, MAS, visual } from '../src/astro/gaia.ts';
import { pixelCentre, pixelOf, pixelsNear } from '../src/astro/healpix.ts';
import {
  FLAG,
  META,
  NONE_I16,
  NONE_U16,
  RECORD,
  CATALOGUES,
  sourcesPath,
  tilePath,
  type Catalogue,
  type SurveyLevel,
  type SurveyManifest,
} from '../src/astro/survey.ts';
import type { Vec3 } from '../src/astro/vec.ts';
import { duckRows, filesOf } from './duckdb.mts';

const root = fileURLToPath(new URL('..', import.meta.url));
const arg = (name: string) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
const hygPath = arg('--hyg'),
  gaiaDir = arg('--gaia');
if (!hygPath || !gaiaDir) throw Error('Usage: build-sky.mts --hyg <hyg_v38.csv.gz> --gaia <directory>');
const out = `${root}public/data/sky/`;
/** Sources of the catalogue (tools/build-catalog.mts compiles them), not shipped. */
const sources = `${root}tools/data/sky/`;

/** The survey's levels: the V band of the stars, and the HEALPix order of the tiles of Gaia. Those of HYG are of order 0. */
const LEVELS = [
  { order: 0, maxV: 6 },
  { order: 1, maxV: 8 },
  { order: 2, maxV: 9 },
  { order: 3, maxV: 10.5 },
  { order: 4, maxV: Infinity },
];
const LICENSES: Record<Catalogue, [source: string, license: string]> = {
  hyg: ['HYG v3.8, David Nash / astronexus, tools/build-sky.mts', 'CC BY-SA 4.0'],
  gaia: [
    'Gaia DR4 gaia_source G < 11.5 with synthetic_photometry_gspc, ESA/Gaia/DPAC, tools/build-sky.mts',
    'CC BY-NC 3.0 IGO',
  ],
};

// ---------------------------------------------------------------- HYG v3.8
const HYG_SHA256 = '9e914eb4544c1d8f4a87e1184bbc5322de1a7d1b9cb3110e870d15bc01c91f9d';
const gz = readFileSync(hygPath);
if (createHash('sha256').update(gz).digest('hex') !== HYG_SHA256) throw Error('Unexpected HYG v3.8 digest');

function parseLine(line: string): string[] {
  const fields: string[] = [];
  let field = '',
    quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      fields.push(field);
      field = '';
    } else field += ch;
  }
  fields.push(field);
  return fields;
}

const lines = gunzipSync(gz).toString('utf8').split(/\r?\n/);
const header = parseLine(lines[0]!);
const col = (name: string) => header.indexOf(name);
const C = {
  id: col('id'),
  hip: col('hip'),
  hd: col('hd'),
  hr: col('hr'),
  gl: col('gl'),
  variable: col('var'),
  base: col('base'),
  proper: col('proper'),
  ra: col('ra'),
  dec: col('dec'),
  dist: col('dist'),
  pmra: col('pmra'),
  pmdec: col('pmdec'),
  mag: col('mag'),
  ci: col('ci'),
  bayer: col('bayer'),
  flam: col('flam'),
  con: col('con'),
};

interface HygStar {
  v: number;
  record: number[];
  hip: number;
  hd: number;
  hr: number;
  name: string;
  bayer: string;
  flamsteed: number;
  con: string;
  gliese: string;
  variable: string;
  base: string;
}
const numberOf = (x: string | undefined) => (x ? Number(x) : 0);
const spaced = (x: string | undefined) => (x ?? '').trim().replace(/\s+/g, ' ');
const hyg: HygStar[] = [];
for (let i = 1; i < lines.length; i++) {
  if (!lines[i]) continue;
  const f = parseLine(lines[i]!);
  if (f[C.id] === '0') continue; // the Sun
  const v = Number(f[C.mag]);
  if (!Number.isFinite(v)) continue;
  const ra = (Number(f[C.ra]) * 15 * Math.PI) / 180,
    dec = (Number(f[C.dec]) * Math.PI) / 180;
  const ca = Math.cos(ra),
    sa = Math.sin(ra),
    cd = Math.cos(dec),
    sd = Math.sin(dec);
  const pmra = Number(f[C.pmra]) * MAS,
    pmdec = Number(f[C.pmdec]) * MAS; // μα* = μα cos δ, as in Hipparcos
  const dist = Number(f[C.dist]);
  const parallax = dist > 0 && dist < 100000 ? (1 / dist) * (Math.PI / 180 / 3600) : 0;
  const ci = f[C.ci] === '' ? NaN : Number(f[C.ci]);
  hyg.push({
    v,
    record: [
      cd * ca,
      cd * sa,
      sd,
      -sa * pmra - sd * ca * pmdec,
      ca * pmra - sd * sa * pmdec,
      cd * pmdec,
      parallax,
      v,
      Number.isFinite(ci) ? colourTemperature(ci) : NaN,
    ],
    hip: numberOf(f[C.hip]),
    hd: numberOf(f[C.hd]),
    hr: numberOf(f[C.hr]),
    name: f[C.proper] ?? '',
    bayer: f[C.bayer] ?? '',
    flamsteed: numberOf(f[C.flam]),
    con: f[C.con] ?? '',
    gliese: spaced(f[C.gl]),
    variable: f[C.variable] ?? '',
    base: spaced(f[C.base]),
  });
}
hyg.sort((a, b) => a.v - b.v);
const count = hyg.length;
const stars = new Float32Array(count * RECORD);
hyg.forEach((s, i) => stars.set(s.record, i * RECORD));

// ---------------------------------------------------------------- Gaia DR4, matched to HYG
/** How well the source that a star has fits it: 1 for a second of arc or a magnitude. */
const fits = new Float64Array(count).fill(Infinity);
/** How far it is from the star, squared. */
const distances = new Float64Array(count).fill(Infinity);
const bins = new Map<number, number[]>();
const key = (x: number, y: number, z: number) => x * 2048 ** 2 + y * 2048 + z;
const bin = (x: number) => Math.floor(x * 500);
// Index each HYG star in every bin intersecting its 3 arcsecond neighbourhood. Some catalogue positions of fast stars
// are years of motion away from J2000 (HYG's Proxima Centauri by 18″): a star faster than 0.5″/yr also matches up to
// ten years of its own motion away, when Gaia measured the same proper motion.
const radius = 3000 * MAS;
const FAST = 500 * MAS,
  YEARS = 10;
const motion = (i: number) => Math.hypot(stars[i * 9 + 3]!, stars[i * 9 + 4]!, stars[i * 9 + 5]!);
const reach = Float64Array.from({ length: count }, (_, i) => radius + (motion(i) > FAST ? YEARS * motion(i) : 0));
for (let i = 0; i < count; i++) {
  const u = stars.subarray(i * 9, i * 9 + 3),
    r = Math.max(reach[i]!, radius + EPOCH_YEARS * motion(i));
  for (let x = bin(u[0]! - r); x <= bin(u[0]! + r); x++)
    for (let y = bin(u[1]! - r); y <= bin(u[1]! + r); y++)
      for (let z = bin(u[2]! - r); z <= bin(u[2]! + r); z++) {
        const k = key(x, y, z);
        if (!bins.has(k)) bins.set(k, []);
        bins.get(k)!.push(i);
      }
}
/**
 * The star of HYG that a source is. Of the sources of a close pair the star is the one that has most of its light, not the
 * one a tenth of a second nearer to where the pair was seen as one. A variable star may be far from its brightness.
 * `still`: the source has no motion, and p is its place of J2017.5. `faint`: it is no star of the survey by itself.
 */
function nearest(p: Vec3, m: Vec3, v: number, still: boolean, faint: boolean) {
  const candidates = bins.get(key(bin(p[0]), bin(p[1]), bin(p[2])));
  let index = -1,
    d = Infinity,
    fit = Infinity;
  if (candidates)
    for (const i of candidates) {
      const o = i * 9;
      const years = still ? EPOCH_YEARS : 0;
      const dist =
        (p[0] - stars[o]! - years * stars[o + 3]!) ** 2 +
        (p[1] - stars[o + 1]! - years * stars[o + 4]!) ** 2 +
        (p[2] - stars[o + 2]! - years * stars[o + 5]!) ** 2;
      if (dist >= reach[i]! ** 2 || (faint && Math.abs(v - stars[o + 7]!) > 1.5)) continue;
      // A wide match must also agree in brightness: a companion shares the motion of its primary.
      const agree =
        !still &&
        Math.hypot(m[0] - stars[o + 3]!, m[1] - stars[o + 4]!, m[2] - stars[o + 5]!) < 0.1 * motion(i) + 20 * MAS &&
        Math.abs(v - stars[o + 7]!) < 1;
      const apart = Math.sqrt(dist) / (1000 * MAS) + Math.min(1.5, Math.abs(v - stars[o + 7]!));
      if (apart < fit && (dist < radius ** 2 || agree)) {
        fit = apart;
        d = dist;
        index = i;
      }
    }
  if (index < 0 || fits[index]! <= fit) return -1;
  fits[index] = fit;
  distances[index] = d;
  return index;
}

/** Sources with G < 11.5, the stars of the survey, and room for those that are only looked at for a star of HYG. */
const BRIGHT = 1947966,
  LIMIT = 11.5,
  n = BRIGHT + 1_000_000;
const source = new BigUint64Array(n);
const gaia = {
  ra: new Float64Array(n),
  dec: new Float64Array(n),
  plx: new Float64Array(n),
  east: new Float64Array(n),
  north: new Float64Array(n),
  g: new Float64Array(n),
  colour: new Float64Array(n),
  velocity: new Float64Array(n),
  /** By the source's own spectrum. */
  v: new Float64Array(n),
  b: new Float64Array(n),
};
const matchedRows = new Int32Array(count).fill(-1);
// The 51″ cells about the faint stars of HYG, now and in J2017.5.
const cells = new Set<number>();
for (let i = 0; i < count; i++) {
  if (stars[i * 9 + 7]! < 10) continue;
  const [x, y, z, mx, my, mz] = stars.subarray(i * 9, i * 9 + 6) as unknown as number[];
  for (const years of [0, EPOCH_YEARS])
    for (const cell of pixelsNear(12, [x! + years * mx!, y! + years * my!, z! + years * mz!], reach[i]!))
      cells.add(cell);
}
mkdirSync(`${root}.tmp`, { recursive: true });
const near = `${root}.tmp/cells-near-hyg.csv`.replaceAll('\\', '/');
writeFileSync(near, 'cell\n' + [...cells].join('\n'));
/** What the relation to G and BP − RP may miss, before the spectrum itself is doubted (mag). */
const DOUBT = 0.5;
let rows = 0,
  bright = 0,
  doubted = 0;
const query = `SELECT s.source_id, ra, dec, parallax, pmra, pmdec, s.g, s.c, rv, p.v, p.b
  FROM read_parquet(${filesOf(gaiaDir, 'stars')}) s LEFT JOIN read_parquet(${filesOf(gaiaDir, 'spectra')}) p USING (source_id)
  WHERE s.g < ${LIMIT} OR (s.source_id >> 35) IN (SELECT cell FROM read_csv('${near}')) ORDER BY s.source_id`;
for await (const f of duckRows(arg('--duckdb') ?? 'duckdb', query)) {
  if (f.length !== 11 || !f[1] || !f[2] || !f[6]) throw Error(f.join());
  if (rows >= n) throw Error('More than ' + n + ' Gaia sources');
  const row = rows++;
  const value = (k: number) => (f[k] ? +f[k]! : NaN);
  source[row] = BigInt(f[0]!);
  gaia.ra[row] = +f[1]!;
  gaia.dec[row] = +f[2]!;
  gaia.plx[row] = +f[3]!;
  gaia.east[row] = +f[4]!;
  gaia.north[row] = +f[5]!;
  gaia.g[row] = +f[6]!;
  gaia.colour[row] = value(7);
  gaia.velocity[row] = value(8);
  const made = visual(gaia.g[row]!, gaia.colour[row]!).v;
  gaia.v[row] = Math.abs(value(9) - made) < DOUBT ? value(9) : NaN;
  gaia.b[row] = value(10);
  if (value(9) && !gaia.v[row]) doubted++;
  const faint = gaia.g[row]! >= LIMIT;
  if (!faint) bright++;
  const { p, mx, my, mz } = astrometry(
    gaia.ra[row]!,
    gaia.dec[row]!,
    gaia.east[row]!,
    gaia.north[row]!,
    gaia.plx[row]!,
  );
  const index = nearest(p, [mx, my, mz], made, !f[4], faint);
  // A source that fits better takes the star; the one it displaces becomes a star of its own.
  if (index >= 0) matchedRows[index] = row;
}
if (bright !== BRIGHT || new Set(source.subarray(0, rows)).size !== rows)
  throw Error('Expected ' + BRIGHT + ' unique Gaia sources, received ' + bright);
/** V and the colour temperature of a source, and whether its spectrum gives them. */
function photometry(row: number) {
  const { v, temperature } = visual(gaia.g[row]!, gaia.colour[row]!),
    seen = gaia.v[row]!;
  if (!Number.isFinite(seen)) return { v, temperature, flag: FLAG.gaiaPhotometry };
  const bv = gaia.b[row]! - seen;
  return { v: seen, temperature: Number.isFinite(bv) ? colourTemperature(bv) : temperature, flag: FLAG.gaiaSpectrum };
}
const matched = new Uint8Array(n);
for (const row of matchedRows) if (row >= 0) matched[row] = 1;

// ---------------------------------------------------------------- One record and one identity per star
// Stars 0…count−1 are HYG's in brightness order, then the Gaia sources HYG lacks, in source order.
const standalone: number[] = [];
for (let row = 0; row < rows; row++) if (!matched[row] && gaia.g[row]! < LIMIT) standalone.push(row);
const total = count + standalone.length;
const records = new Float32Array(total * RECORD);
records.set(stars);
const ids = new BigUint64Array(total);
const g = new Uint16Array(total).fill(NONE_U16),
  colour = new Int16Array(total).fill(NONE_I16),
  velocity = new Int16Array(total).fill(NONE_I16),
  flags = new Uint16Array(total);
const short = (x: number) => (Number.isFinite(x) ? Math.min(32767, Math.max(-32767, Math.round(x))) : NONE_I16);
// The sources that are stars of their own, by 51″ cells, for the companions of the stars of HYG.
const companions = new Map<number, number[]>();
const place = (row: number) =>
  astrometry(gaia.ra[row]!, gaia.dec[row]!, gaia.east[row]!, gaia.north[row]!, gaia.plx[row]!).p;
for (const row of standalone) {
  const cell = pixelOf(12, place(row));
  if (!companions.has(cell)) companions.set(cell, []);
  companions.get(cell)!.push(row);
}
const APART = 10000 * MAS;
const light = (v: number) => 10 ** (-0.4 * v);
/** Whether V of a star of HYG is that of it and its companions together, which are drawn beside it. */
function together(i: number, own: number) {
  const o = i * 9,
    u: Vec3 = [stars[o]!, stars[o + 1]!, stars[o + 2]!];
  let sum = light(own);
  for (const cell of pixelsNear(12, u, APART))
    for (const row of companions.get(cell) ?? []) {
      const p = place(row);
      if (Math.hypot(p[0] - u[0], p[1] - u[1], p[2] - u[2]) < APART) sum += light(photometry(row).v);
    }
  const pair = -2.5 * Math.log10(sum),
    v = stars[o + 7]!;
  return own - pair > 0.1 && Math.abs(v - pair) < Math.abs(v - own);
}
const tally = { adopted: 0, parted: 0, coloured: 0, stilled: 0, white: 0 };
/** Whether a star is wholly Gaia's. */
const ofGaia = new Uint8Array(total);
/**
 * Whether the source of a star of HYG stands for it. One that is bright, fast or unresolved keeps the Hipparcos solution, unless
 * HYG's V is that of a pair or its colour is missing: then only Gaia has the star as it is.
 */
function better(i: number, row: number) {
  const fits =
    stars[i * 9 + 7]! >= 6 && motion(i) <= FAST && gaia.plx[row]! > 0 && distances[i]! <= (1000 * MAS) ** 2;
  if (fits) tally.adopted++;
  const pair = together(i, photometry(row).v),
    colourless = Number.isNaN(stars[i * RECORD + 8]!) && motion(i) <= FAST;
  if (pair) tally.parted++;
  if (!fits && (pair || colourless)) {
    if (colourless) tally.coloured++;
    if (!gaia.east[row] && !gaia.north[row] && motion(i) > 0) tally.stilled++;
  }
  return fits || pair || colourless;
}
for (let i = 0; i < total; i++) {
  const row = i < count ? matchedRows[i]! : standalone[i - count]!;
  flags[i] = i < count ? FLAG.hyg : 0;
  if (row >= 0) {
    ids[i] = source[row]!;
    g[i] = Math.round(gaia.g[row]! * 1000);
    colour[i] = short(gaia.colour[row]! * 1000);
    velocity[i] = short(gaia.velocity[row]! * 10);
  }
  if (row >= 0 && (i >= count || better(i, row))) {
    const { p, mx, my, mz, parallax } = astrometry(
      gaia.ra[row]!,
      gaia.dec[row]!,
      gaia.east[row]!,
      gaia.north[row]!,
      gaia.plx[row]!,
    );
    const { v, temperature, flag } = photometry(row);
    records.set([...p, mx, my, mz, parallax, v, temperature], i * RECORD);
    flags[i] = flags[i]! | FLAG.gaiaAstrometry | flag;
    ofGaia[i] = 1;
  } else if (Number.isNaN(records[i * RECORD + 8]!)) {
    // Neither has its colour: that of the Sun.
    records[i * RECORD + 8] = colourTemperature(0.65);
    tally.white++;
  }
}

const broken = records.findIndex((x) => !Number.isFinite(x));
if (broken >= 0) throw Error(`Star ${Math.floor(broken / RECORD)} has no number in field ${broken % RECORD}`);

// ---------------------------------------------------------------- Levels and tiles
const at = (i: number): Vec3 => [records[i * 9]!, records[i * 9 + 1]!, records[i * 9 + 2]!];
const levelOf = (v: number) => LEVELS.findIndex((l) => v < l.maxV);
/** Of a catalogue, the stars of a level by pixel. */
const membersOf = (catalogue: Catalogue) => {
  const members = LEVELS.map(() => new Map<number, number[]>());
  for (let i = 0; i < total; i++) {
    if (!!ofGaia[i] !== (catalogue === 'gaia')) continue;
    const level = levelOf(records[i * 9 + 7]!);
    const pixel = pixelOf(orderOf(catalogue, level), at(i));
    const tiles = members[level]!;
    if (!tiles.has(pixel)) tiles.set(pixel, []);
    tiles.get(pixel)!.push(i);
  }
  return members;
};
const orderOf = (catalogue: Catalogue, level: number) => (catalogue === 'hyg' ? 0 : LEVELS[level]!.order);
for (const old of ['stars', 'sources', 'hyg', 'gaia']) rmSync(out + old, { recursive: true, force: true });
rmSync(`${out}stars.json`, { force: true });
const idOf = new Int32Array(total).fill(-1);
const manifests: SurveyManifest[] = [];
let first = 0,
  bytes = 0,
  largest = 0;
for (const catalogue of CATALOGUES) {
  const members = membersOf(catalogue),
    levels: SurveyLevel[] = [],
    before = first;
  for (let k = 0; k < LEVELS.length; k++) {
    const { maxV } = LEVELS[k]!,
      order = orderOf(catalogue, k);
    mkdirSync(`${out}${catalogue}/L${k}`, { recursive: true });
    mkdirSync(`${out}sources/${catalogue}/L${k}`, { recursive: true });
    const level: SurveyLevel = {
      order,
      minV: k ? LEVELS[k - 1]!.maxV : -30,
      maxV: Number.isFinite(maxV) ? maxV : 30,
      count: 0,
      tiles: [],
    };
    for (const pixel of [...members[k]!.keys()].sort((a, b) => a - b)) {
      // Brightest first; equal V in star order.
      const tile = members[k]!.get(pixel)!.sort((a, b) => records[a * 9 + 7]! - records[b * 9 + 7]! || a - b);
      const data = Buffer.alloc(tile.length * RECORD * 4);
      const meta = Buffer.alloc(tile.length * META);
      const centre = pixelCentre(order, pixel);
      let reachOf = 0;
      tile.forEach((i, row) => {
        idOf[i] = first + row;
        for (let j = 0; j < RECORD; j++) data.writeFloatLE(records[i * 9 + j]!, (row * RECORD + j) * 4);
        const o = row * META;
        meta.writeBigUInt64LE(ids[i]!, o);
        meta.writeUInt16LE(g[i]!, o + 8);
        meta.writeInt16LE(colour[i]!, o + 10);
        meta.writeInt16LE(velocity[i]!, o + 12);
        meta.writeUInt16LE(flags[i]!, o + 14);
        // The angle from the pixel centre, plus the motion over 1900–2100 and parallax at up to 2 AU; normalization
        // can at most double the shift.
        const u = at(i);
        const cross = Math.hypot(
          u[1] * centre[2] - u[2] * centre[1],
          u[2] * centre[0] - u[0] * centre[2],
          u[0] * centre[1] - u[1] * centre[0],
        );
        const angle = Math.atan2(cross, u[0] * centre[0] + u[1] * centre[1] + u[2] * centre[2]);
        const shift =
          101 * Math.hypot(records[i * 9 + 3]!, records[i * 9 + 4]!, records[i * 9 + 5]!) + 2 * records[i * 9 + 6]!;
        reachOf = Math.max(reachOf, angle + 2 * shift);
      });
      writeFileSync(`${out}${tilePath(catalogue, k, pixel)}`, data);
      writeFileSync(`${out}${sourcesPath(catalogue, k, pixel)}`, meta);
      const digest = (b: Buffer) => createHash('sha256').update(b).digest('hex').slice(0, 16);
      level.tiles.push([pixel, first, tile.length, Math.ceil(reachOf * 1e6 + 1) / 1e6, digest(data), digest(meta)]);
      level.count += tile.length;
      first += tile.length;
      bytes += data.length + meta.length;
      largest = Math.max(largest, tile.length);
    }
    levels.push(level);
  }
  const [source, license] = LICENSES[catalogue],
    manifest: SurveyManifest = { catalogue, source, license, count: first - before, levels };
  writeFileSync(`${out}${catalogue}.json`, JSON.stringify(manifest));
  manifests.push(manifest);
}

// ---------------------------------------------------------------- Identities, by id
const numbers = (['hip', 'hd', 'hr'] as const).map((c) =>
  hyg
    .map((s, i) => [s[c], idOf[i]!] as const)
    .filter(([number]) => number > 0)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]),
);
const table = new Uint32Array(5 + numbers.reduce((s, c) => s + c.length * 2, 0));
table.set([0x4d554e53, 2, ...numbers.map((c) => c.length)]); // 'SNUM'
let o = 5;
for (const c of numbers) for (const [number, id] of c) table.set([number, id], (o += 2) - 2);
writeFileSync(`${out}star-numbers.bin`, new Uint8Array(table.buffer));

// The GCVS name of a variable is its Bayer designation when it has one ("Alp" for Betelgeuse).
const named = hyg
  .flatMap((s, i) => {
    const variable = s.variable && s.variable !== s.bayer.replace(/-\d+$/, '') ? s.variable : '';
    return s.name || s.bayer || s.flamsteed || s.gliese || s.variable
      ? [
          [
            idOf[i]!,
            s.name,
            s.bayer,
            s.flamsteed,
            s.con,
            s.gliese,
            variable ? variable : s.variable ? '=' : '',
          ] as const,
        ]
      : [];
  })
  .sort((a, b) => a[0] - b[0]);
const systems = new Map<string, number[]>();
hyg.forEach((s, i) => s.base && systems.set(s.base, [...(systems.get(s.base) ?? []), idOf[i]!]));
const multiple = [...systems]
  .filter(([, ids]) => ids.length > 1)
  .map(([label, ids]) => [label, ...ids.sort((a, b) => a - b)]);
writeFileSync(
  `${sources}star-ids.json`,
  JSON.stringify({
    source: 'HYG v3.8 (CC BY-SA 4.0), David Nash / astronexus',
    count: total,
    stars: named,
    systems: multiple,
  }),
);

console.log({
  hyg: count,
  gaia: bright,
  looked: rows - bright,
  matched: matchedRows.filter((row) => row >= 0).length,
  ...tally,
  doubted,
  spectra: flags.filter((f) => f & FLAG.gaiaSpectrum).length,
  stars: total,
  levels: manifests.flatMap(({ catalogue, levels }) =>
    levels.map((l) => `${catalogue} V<${l.maxV}: ${l.count} stars, ${l.tiles.length} tiles of order ${l.order}`),
  ),
  largest,
  MiB: +(bytes / 1048576).toFixed(1),
  named: named.length,
  systems: multiple.length,
});
