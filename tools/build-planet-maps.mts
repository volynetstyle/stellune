// The maps of the planets' surfaces → public/textures/<planet>.avif, the rings of Saturn → public/textures/saturn-rings.bin, and
// what is known about them → src/physics/planetMapData.ts.
//
//   pnpm data:planet-maps [planet ... | rings | together]     (then pnpm data:roots)
//
// Each part can be made on its own; `together` only writes planetMapData.ts from the parts that were made.
//
// A map says what a place reflects of X, Y and Z relative to the rest of its planet, and holds no light: the sources had the
// darkening toward the limb taken out by a law that they state, and shaders/mapped.wgsl puts it back for the moment that
// is shown. Each filter is a measurement at one wavelength. Between two of them the reflectance goes along a straight
// line; the measured spectrum of the whole disc (planetData.ts) and sunlight weigh them. Nothing is sharpened, and no contrast or
// colour is raised. spec/planets.md says what was refused.
//
// Sources, fetched into .cache/planets and checked by digest:
//   Hubble OPAL global maps (Simon, Wong & Orton 2015), doi:10.17909/T9G593, CC BY 4.0: Jupiter, Saturn, Uranus, Neptune.
//   MGS TES bolometric albedo (Christensen et al. 2001, by USGS), and HST/WFPC2 images of 1999 calibrated to I/F (Bell
//   2004, PDS HST-M-WFPC2-3-V1.0), public domain: Mars.
//   HST/WFC3 images of program 15262 (MAST) and the Cassini UVIS occultation of β Centauri, rev. 81
//   (Colwell et al. 2010, PDS Ring-Moon Systems Node), public domain: the rings. The Sun: CALSPEC sun_reference_stis_002.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { verified } from '../src/asset.ts';
import { PLANETS, type PlanetName } from '../src/astro/bodies.ts';
import { Ephemeris, type EphemerisManifest } from '../src/astro/ephemeris.ts';
import { spotLongitude } from '../src/astro/redSpot.ts';
import { observeSky } from '../src/astro/sky.ts';
import { instant } from '../src/astro/time.ts';
import { dot, matmul, mul, transpose, type Vec3 } from '../src/astro/vec.ts';
import { PLANET_REFLECTANCE } from '../src/physics/planetData.ts';
import { ringLight } from '../src/physics/planetSurface.ts';
import { BAND_CENTRE_NM, CIE_V_SCOTOPIC, CIE_X, CIE_Y, CIE_Z, SOLAR_IRRADIANCE } from '../src/physics/spectralData.ts';
import { toAvif } from './avif.mts';

const root = fileURLToPath(new URL('..', import.meta.url)),
  CACHE = root + '.cache/planets/',
  DEG = Math.PI / 180;
mkdirSync(CACHE, { recursive: true });

// ---------------------------------------------------------------- the sources
const OPAL = 'https://archive.stsci.edu/hlsps/opal/';
const opal = (cycle: number, planet: string, id: string, filter: string) => {
  const name = `hlsp_opal_hst_wfc3-uvis_${planet}-${id}_${filter}_v1_globalmap.fits`;
  return [name, `${OPAL}cycle${cycle}/${planet}/${name}`] as const;
};
const mast = (id: string) =>
  [`${id}_drz.fits`, `https://mast.stsci.edu/api/v0.1/Download/file?uri=mast:HST/product/${id}_drz.fits`] as const;
const usgs = (name: string) => [name, 'https://planetarymaps.usgs.gov/mosaic/' + name] as const;
const RING_DEPTHS = 'UVIS_HSP_2008_231_BETCEN_I_TAU10KM.TAB',
  SUN = 'sun_reference_stis_002.fits';

const DIGESTS = JSON.parse(readFileSync(root + 'tools/data/planet-sources.json', 'utf8')) as Record<string, string>;
/** The path of a source, once it is there and is what it was. */
function source([name, url]: readonly [string, string]) {
  const path = CACHE + name;
  if (!existsSync(path)) execFileSync('curl', ['-sSfL', '--retry', '3', '-o', path, url], { stdio: 'inherit' });
  const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
  if (DIGESTS[name] === undefined) console.log(`unknown digest: "${name}": "${digest}",`);
  else if (DIGESTS[name] !== digest) throw new Error(`${name}: digest ${digest}, expected ${DIGESTS[name]}`);
  return path;
}

interface Image {
  width: number;
  height: number;
  data: Float32Array;
}
interface Unit {
  header: Record<string, string>;
  at: number;
  bytes: Buffer;
}
/** The units of a FITS file. */
function fits(path: string): Unit[] {
  const bytes = readFileSync(path),
    units: Unit[] = [];
  for (let at = 0; at + 2880 <= bytes.length;) {
    const header: Record<string, string> = {};
    for (let end = false; !end; at += 2880)
      for (let i = 0; i < 36; i++) {
        const card = bytes.toString('latin1', at + 80 * i, at + 80 * i + 80);
        if (card.startsWith('END     ')) end = true;
        const [, key, value] = /^(\S+)\s*=\s*('[^']*'|[^/]*)/.exec(card) ?? [];
        if (key) header[key] = value!.replace(/'/g, '').trim();
      }
    units.push({ header, at, bytes });
    const axes = Number(header.NAXIS ?? 0);
    let count = axes ? 1 : 0;
    for (let i = 1; i <= axes; i++) count *= Number(header['NAXIS' + i]);
    at += Math.ceil(((Math.abs(Number(header.BITPIX)) / 8) * (count + Number(header.PCOUNT ?? 0))) / 2880) * 2880;
  }
  return units;
}
/** The first image of 32-bit floats, in the order of the file. */
function fitsImage(path: string): Image & { header: Record<string, string> } {
  const units = fits(path),
    unit = units.find(({ header: h }) => h.BITPIX === '-32' && h.NAXIS === '2')!;
  const width = Number(unit.header.NAXIS1),
    height = Number(unit.header.NAXIS2),
    data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = unit.bytes.readFloatBE(unit.at + 4 * i);
  return { width, height, data, header: { ...units[0]!.header, ...unit.header } };
}

// ---------------------------------------------------------------- colour
const CHANNELS = [CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC];
/** What each filter has to say about a channel of a surface of this mean reflectance: shares that add up to one. */
function shares(centres: readonly number[], reflectance?: readonly number[]) {
  return CHANNELS.map((response) => {
    const own = centres.map(() => 0);
    let all = 0;
    for (const [b, nm] of BAND_CENTRE_NM.entries()) {
      const light = SOLAR_IRRADIANCE[b]! * response[b]! * (reflectance?.[b] ?? 1);
      all += light;
      let i = 0;
      while (i < centres.length - 2 && centres[i + 1]! < nm) i++;
      const t = Math.min(1, Math.max(0, (nm - centres[i]!) / (centres[i + 1]! - centres[i]!)));
      own[i]! += light * (1 - t);
      own[i + 1]! += light * t;
    }
    return own.map((v) => v / all);
  });
}
/** The mean reflectance of a disc in each channel. */
const discAlbedo = (reflectance: readonly number[]) =>
  CHANNELS.map((response) => {
    let light = 0,
      all = 0;
    for (let b = 0; b < BAND_CENTRE_NM.length; b++) {
      light += SOLAR_IRRADIANCE[b]! * response[b]! * reflectance[b]!;
      all += SOLAR_IRRADIANCE[b]! * response[b]!;
    }
    return light / all;
  });

/** Solves a small symmetric system. */
function solve(a: number[][], b: number[]) {
  const n = b.length,
    m = a.map((row, i) => [...row, b[i]!]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r]![i]!) > Math.abs(m[p]![i]!)) p = r;
    [m[i], m[p]] = [m[p]!, m[i]!];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = m[r]![i]! / m[i]![i]!;
      for (let c = i; c <= n; c++) m[r]![c]! -= f * m[i]![c]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

// ---------------------------------------------------------------- the maps
interface Filter extends Image {
  /** Pivot wavelength, and the exponent of Minnaert's law that was taken out of the map. */
  nm: number;
  k: number;
  /** The day of the first image in the map. */
  taken?: string;
}
interface Made {
  face: number;
  /** Whether the latitudes of the image are planetographic. */
  graphic: boolean;
  filters: Filter[];
  credit: string;
}
const latitudeOf = (y: number, height: number) => 90 - ((y + 0.5) * 180) / height;

/** The mean along each latitude, NaN where a tenth of it or more was not seen. */
function zones({ width, height, data }: Image, seen: Uint8Array) {
  return Float64Array.from({ length: height }, (_, y) => {
    let sum = 0,
      n = 0;
    for (let x = 0; x < width; x++)
      if (seen[y * width + x]) {
        sum += data[y * width + x]!;
        n++;
      }
    return n > 0.9 * width ? sum / n : NaN;
  });
}

/** Box means of `half` texels to each side, along a row, round the planet. */
function alongRows(data: Float32Array, width: number, height: number, half: number) {
  const out = new Float32Array(data.length);
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let x = -half; x <= half; x++) sum += data[y * width + ((x + width) % width)]!;
    for (let x = 0; x < width; x++) {
      out[y * width + x] = sum / (2 * half + 1);
      sum += data[y * width + ((x + half + 1) % width)]! - data[y * width + ((x - half + width) % width)]!;
    }
  }
  return out;
}
/** The same along a meridian, as far as the map goes. */
function alongColumns(data: Float32Array, width: number, height: number, half: number) {
  const out = new Float32Array(data.length);
  for (let y = 0; y < height; y++) {
    const from = Math.max(0, y - half),
      to = Math.min(height - 1, y + half);
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let j = from; j <= to; j++) sum += data[j * width + x]!;
      out[y * width + x] = sum / (to - from + 1);
    }
  }
  return out;
}

/**
 * Fills what was not seen, and clears a map of what belongs to the way it was made.
 *  margin   degrees next to the unseen that are not trusted: there the surface was seen from the side;
 *  upTo     the latitude from which on, to the north, the surface was seen from the side alone;
 *  seams    beyond this latitude the pictures that the map was put together from do not meet at one brightness. What is broad
 *           along a latitude is taken out;
 *  moons    a spot smaller than 6° that differs by more than this from its surroundings is a moon or its shadow;
 *  smooth   degrees of a Gaussian, for a map finer than the telescope;
 *  even     only the zones are kept.
 */
function cleared(
  map: Filter,
  how: { margin: number; upTo?: number; seams?: number; moons?: number; smooth?: number; even?: boolean },
): Filter {
  const { width, height } = map,
    per = height / 180,
    data = Float32Array.from(map.data),
    margin = Math.round(how.margin * per);
  if (how.upTo !== undefined) data.fill(0, 0, Math.round((90 - how.upTo) * per) * width);
  let seen: Uint8Array = Uint8Array.from(data, (v) => (v > 0 ? 1 : 0));
  for (let x = 0; x < width; x++) {
    let last = -1e9;
    const near = new Uint8Array(height);
    for (let y = 0; y < height; y++) {
      if (!seen[y * width + x]) last = y;
      if (y - last <= margin) near[y] = 1;
    }
    last = 1e9;
    for (let y = height - 1; y >= 0; y--) {
      if (!seen[y * width + x]) last = y;
      if (last - y <= margin) near[y] = 1;
    }
    for (let y = 0; y < height; y++) if (near[y]) data[y * width + x] = 0;
  }
  seen = Uint8Array.from(data, (v) => (v > 0 ? 1 : 0));
  const image = { width, height, data };
  if (how.moons) {
    const half = Math.round(3 * per),
      row = new Float32Array(2 * half + 1);
    let cut = 0;
    for (let y = 0; y < height; y++) {
      const old = data.slice(y * width, (y + 1) * width);
      for (let x = 0; x < width; x++) {
        if (!old[x]) continue;
        for (let i = -half; i <= half; i++) row[i + half] = old[(x + i + width) % width]!;
        const median = Float32Array.from(row).sort()[half]!;
        if (median > 0 && Math.abs(old[x]! / median - 1) > how.moons) {
          data[y * width + x] = median;
          cut++;
        }
      }
    }
    console.log(`  ${map.nm} nm: ${cut} texels of moons`);
  }
  const zone = zones(image, seen);
  // Between the zones that were seen a straight line, beyond them the mean of the last three degrees.
  const known = [...zone.keys()].filter((y) => zone[y]! > 0),
    edge = Math.max(1, Math.round(3 * per)),
    mean = (rows: number[]) => rows.reduce((s, y) => s + zone[y]!, 0) / rows.length;
  const north = mean(known.slice(0, edge)),
    south = mean(known.slice(-edge));
  // Toward a pole that was not seen the zones go over into that mean, without a step.
  const first = known[0]!,
    last = known.at(-1)!,
    toward = (v: number, end: number, rows: number) => end + (v - end) * Math.min(1, Math.max(0, rows / edge));
  const filled = zone.map((v, y) => {
    if (v > 0) {
      if (first > 0) v = toward(v, north, y - first);
      return last < height - 1 ? toward(v, south, last - y) : v;
    }
    const before = known.filter((k) => k < y).at(-1),
      after = known.find((k) => k > y);
    if (before === undefined) return north;
    if (after === undefined) return south;
    const a = mean(known.filter((k) => k <= before).slice(-edge)),
      b = mean(known.filter((k) => k >= after).slice(0, edge));
    return a + ((b - a) * (y - before)) / (after - before);
  });
  // Ratios to the zone, one where nothing was seen.
  let ratio = data.map((v, i) => (how.even || !v ? 1 : v / filled[Math.floor(i / width)]!));
  if (how.seams !== undefined && !how.even) {
    const broad = alongColumns(
      alongRows(ratio, width, height, Math.round(6 * per)),
      width,
      height,
      Math.round(4 * per),
    );
    ratio = ratio.map((v, i) => {
      const latitude = Math.abs(latitudeOf(Math.floor(i / width), height)),
        share = Math.min(1, Math.max(0, (latitude - how.seams!) / 10));
      return v / (1 + share * (broad[i]! - 1));
    });
  }
  // The seen gives way to the zone within two degrees of its end.
  const soft = Math.round(2 * per);
  const weight = alongColumns(alongRows(Float32Array.from(seen), width, height, soft), width, height, soft);
  let out = ratio.map((v, i) => {
    const w = Math.min(1, Math.max(0, 2 * weight[i]! - 1));
    return filled[Math.floor(i / width)]! * (1 + (v - 1) * w);
  });
  if (how.smooth) {
    // Three boxes are nearly a Gaussian. Along a latitude they are as wide on the ground as along a meridian.
    const box = (sigma: number) => Math.max(0, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2)),
      half = box(how.smooth * per);
    for (let i = 0; i < 3; i++) {
      const wide = new Float32Array(out.length);
      for (let y = 0; y < height; y++) {
        const own = Math.min(
          width / 4,
          box((how.smooth * per) / Math.max(0.05, Math.cos(latitudeOf(y, height) * DEG))),
        );
        wide.set(alongRows(out.subarray(y * width, (y + 1) * width), width, 1, own), y * width);
      }
      out = alongColumns(wide, width, height, half);
    }
  }
  const unseen = seen.reduce((n, v) => n + (v ? 0 : 1), 0) / seen.length;
  console.log(`  ${map.nm} nm: ${(100 * unseen).toFixed(1)} % of the map filled, ${known.length} zones seen`);
  return { ...map, data: out };
}

const hubble = (cycle: number, planet: string, id: string, filters: readonly (readonly [string, number, number])[]) =>
  filters
    .map(([name, nm, k]): Filter => {
      const { width, height, data, header } = fitsImage(source(opal(cycle, planet, id, name)));
      console.log(`  ${planet} ${name}: ${width} × ${height}, from ${header['DATE-OBS']}`);
      return { width, height, data, nm, k, taken: header['DATE-OBS']!.slice(0, 10) };
    })
    .map((map, _, all) => ({ ...map, data: map.data.map((v, i) => (all.every((f) => f.data[i]! > 0) ? v : 0)) }));

/** An uncompressed TIFF of one 32-bit float a pixel, from its first directory. */
function tiff(path: string): Image {
  const b = readFileSync(path);
  if (b.toString('latin1', 0, 2) !== 'II' || b.readUInt16LE(2) !== 42)
    throw new Error(`${path}: not a little-endian TIFF`);
  const at = b.readUInt32LE(4);
  const tag = (id: number, other = 1): number[] => {
    for (let i = 0, o = at + 2; i < b.readUInt16LE(at); i++, o += 12) {
      if (b.readUInt16LE(o) !== id) continue;
      const short = b.readUInt16LE(o + 2) === 3,
        count = b.readUInt32LE(o + 4),
        from = count * (short ? 2 : 4) <= 4 ? o + 8 : b.readUInt32LE(o + 8);
      return Array.from({ length: count }, (_, k) =>
        short ? b.readUInt16LE(from + 2 * k) : b.readUInt32LE(from + 4 * k),
      );
    }
    return [other];
  };
  const [width, height, bits, compression, samples, rows, format] = [256, 257, 258, 259, 277, 278, 339].map(
    (id) => tag(id)[0]!,
  );
  if (bits !== 32 || format !== 3 || compression !== 1 || samples !== 1)
    throw new Error(`${path}: another kind of TIFF`);
  const strips = tag(273),
    data = new Float32Array(width! * height!);
  for (let y = 0; y < height!; y++) {
    const from = strips[Math.floor(y / rows!)]! + (y % rows!) * width! * 4;
    for (let x = 0; x < width!; x++) data[y * width! + x] = b.readFloatLE(from + 4 * x);
  }
  return { width: width!, height: height!, data };
}

/**
 * What a place of Mars reflects at the wavelengths of Hubble's filters by its bolometric albedo, relative, and the exponent
 * of Minnaert's law at each: from images of the whole planet on four days of April and May 1999, calibrated to I/F, with the
 * angles of the light at every place. The bright deserts and the dark plains part in the red and hardly in the violet;
 * the caps are bright in both. Clouds are what does not follow the albedo, and are left out as such.
 */
function marsColour(albedo: Image) {
  const DAYS = ['990427', '990428', '990501', '990506'],
    BANDS = [2, 3, 4, 5, 6, 7],
    NM = [408.6, 501.2, 546.8, 589.3, 630.6, 673.2],
    CLASSES = 10,
    [LOW, HIGH] = [0.1, 0.31],
    MIDDLE = 0.2;
  const classOf = (a: number) => Math.floor(((a - LOW) / (HIGH - LOW)) * CLASSES),
    median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;
  const exponents = BANDS.map((): number[] => []),
    levels = BANDS.map(() => Array.from({ length: CLASSES + 1 }, (): number[] => [])),
    places = Array.from({ length: CLASSES + 1 }, (): number[] => []);
  for (const day of DAYS) {
    const name = `${day}_cyl.cub`,
      [{ header, at, bytes }] = fits(
        source([name, `https://pds-geosciences.wustl.edu/mars/hst-m-wfpc2-3-v1/hstm_0001/data/19${day}/${name}`]),
      ) as [Unit],
      [width, height, planes] = [1, 2, 3].map((i) => Number(header['NAXIS' + i])) as [number, number, number];
    if (header.BITPIX !== '-32' || planes !== 14 || width !== 2 * height) throw new Error(`${name}: another cube`);
    const plane = (p: number, i: number) => bytes.readFloatBE(at + 4 * (p * width * height + i)),
      cosine = (p: number, i: number) => Math.cos(plane(p, i) * DEG);
    // The mean albedo of each of its places, from 0° E and the north, in whichever way the cube is laid out.
    const per = albedo.width / width,
      coarse = new Float64Array(width * height);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        let sum = 0,
          n = 0;
        for (let j = Math.floor(y * per); j < (y + 1) * per; j++)
          for (let i = Math.floor(x * per); i < (x + 1) * per; i++) {
            const v = albedo.data[j * albedo.width + i]!;
            if (v > 0) {
              sum += v;
              n++;
            }
          }
        coarse[y * width + x] = n ? sum / n : 0;
      }
    const known: { i: number; x: number; y: number; m: number; m0: number }[] = [];
    for (let i = 0; i < width * height; i++) {
      const m = cosine(12, i),
        m0 = cosine(13, i);
      if (m > 0.35 && m0 > 0.35 && plane(7, i) > 0.01) known.push({ i, x: i % width, y: Math.floor(i / width), m, m0 });
    }
    let way = { r: 0, place: (_x: number, _y: number) => 0, said: '' };
    for (const down of [true, false])
      for (const east of [true, false])
        for (const from of [0, width / 2]) {
          const place = (x: number, y: number) =>
            (down ? y : height - 1 - y) * width + (((((east ? x : width - 1 - x) + from) % width) + width) % width);
          const s = [0, 0, 0, 0, 0, 0];
          for (const { i, x, y, m, m0 } of known) {
            const a = coarse[place(x, y)]!,
              b = plane(7, i) * m * (m * m0) ** -0.7;
            if (!a) continue;
            [1, a, b, a * a, b * b, a * b].forEach((v, k) => (s[k]! += v));
          }
          const [n, a, b, aa, bb, ab] = s as [number, number, number, number, number, number],
            r = (n * ab - a * b) / Math.sqrt((n * aa - a * a) * (n * bb - b * b));
          if (r > way.r)
            way = {
              r,
              place,
              said: `${down ? 'north' : 'south'} first, ${east ? 'east' : 'west'}, from ${from ? 180 : 0}°`,
            };
        }
    const cap = known
      .map(({ x, y }) => way.place(x, y))
      .filter((to) => latitudeOf(Math.floor(to / width), height) > 76)
      .map((to) => coarse[to]!)
      .sort((a, b) => a - b);
    console.log(
      `  the albedo north of 76°, by tenths: ${Array.from({ length: 11 }, (_, i) => (cap[Math.round((i * (cap.length - 1)) / 10)] ?? NaN).toFixed(3)).join(' ')}`,
    );
    console.log(
      `  ${day}: ${known.length} places, laid out ${way.said}: correlation with the albedo ${way.r.toFixed(3)}`,
    );
    if (way.r < 0.7) throw new Error(`${name}: no such Mars`);
    for (const [b, band] of BANDS.entries()) {
      let own: { c: number; a: number; x: number; y: number }[] = [];
      for (const { i, x, y, m, m0 } of known) {
        const to = way.place(x, y),
          a = coarse[to]!,
          light = plane(band, i),
          latitude = latitudeOf(Math.floor(to / width), height);
        const ice = latitude > 76 && a > HIGH,
          c = ice ? CLASSES : Math.abs(latitude) < 55 ? classOf(a) : -1;
        if (c >= 0 && c <= CLASSES && (ice || c < CLASSES) && light > 0)
          own.push({ c, a, x: Math.log(m * m0), y: Math.log(light * m) });
      }
      let k = 0.7,
        mean = new Map<number, { n: number; a: number; x: number; y: number }>();
      for (let round = 0; round < 4; round++) {
        mean = new Map();
        for (const { c, a, x, y } of own) {
          const s = mean.get(c) ?? { n: 0, a: 0, x: 0, y: 0 };
          s.n++;
          s.a += a;
          s.x += x;
          s.y += y;
          mean.set(c, s);
        }
        for (const s of mean.values()) for (const key of ['a', 'x', 'y'] as const) s[key] /= s.n;
        let xy = 0,
          xx = 0;
        for (const { c, x, y } of own)
          if (c < CLASSES) {
            const s = mean.get(c)!;
            xy += (x - s.x) * (y - s.y);
            xx += (x - s.x) ** 2;
          }
        k = xy / xx;
        const off = ({ c, x, y }: { c: number; x: number; y: number }) => y - mean.get(c)!.y - k * (x - mean.get(c)!.x);
        const spread = Math.sqrt(own.reduce((s, p) => s + off(p) ** 2, 0) / own.length);
        if (round < 3) own = own.filter((p) => Math.abs(off(p)) < 2 * spread);
      }
      const level = (c: number) => Math.exp(mean.get(c)!.y - k * mean.get(c)!.x),
        usual = classOf(MIDDLE);
      exponents[b]!.push(k);
      for (const [c, s] of mean)
        if (s.n > 100) {
          levels[b]![c]!.push(level(c) / level(usual));
          places[c]!.push(s.a);
        }
      const show = (c: number) => (mean.has(c) ? (level(c) / level(usual)).toFixed(3) : '–');
      console.log(
        `    ${NM[b]} nm: k ${k.toFixed(3)}, I/F ${level(usual).toFixed(4)} at ${MIDDLE}; by the albedo from ${LOW} to ${HIGH} ${Array.from({ length: CLASSES }, (_, c) => show(c)).join(' ')}, ice ${show(CLASSES)}`,
      );
    }
  }
  const used = places.map((v, c) => (v.length && c < CLASSES ? c : -1)).filter((c) => c >= 0),
    x = used.map((c) => median(places[c]!));
  return NM.map((nm, b) => {
    const y = used.map((c) => median(levels[b]![c]!)),
      ice = median(levels[b]![CLASSES]!);
    console.log(
      `  ${nm} nm: k ${median([...exponents[b]!]).toFixed(3)}; ${used.map((_, i) => `${x[i]!.toFixed(3)}: ${y[i]!.toFixed(3)}`).join(', ')}, ice ${ice.toFixed(3)}`,
    );
    return {
      nm,
      k: median(exponents[b]!),
      /** Straight between the classes, and on as between the last two. The albedo ends at 0.32, for a bright desert as for
       *  ice: what is brighter than any desert's class is ice near a pole. */
      of(a: number, latitude: number) {
        let i = 0;
        while (i < x.length - 2 && x[i + 1]! < a) i++;
        const soil = y[i]! + ((y[i + 1]! - y[i]!) * (a - x[i]!)) / (x[i + 1]! - x[i]!),
          ramp = (v: number, zero: number, one: number) => Math.min(1, Math.max(0, (v - zero) / (one - zero))),
          share = ramp(a, x.at(-1)!, 0.315) * ramp(Math.abs(latitude), 60, 70);
        return soil + share * (ice - soil);
      },
    };
  });
}

/** The Great Red Spot on a map: System III west longitude, radians. It is the darkest thing in the violet between 27° and
 *  17° S against the red. */
function redSpot(violet: Filter, red: Filter) {
  const { width, height } = red,
    per = width / 360,
    from = Math.round((90 + 18) * per),
    to = Math.round((90 + 27) * per),
    line = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    let v = 0,
      r = 0;
    for (let y = from; y < to; y++) {
      v += violet.data[y * width + x]!;
      r += red.data[y * width + x]!;
    }
    line[x] = r / v;
  }
  if (height !== width / 2) throw new Error('not a whole map');
  const smooth = alongRows(line, width, 1, Math.round(3 * per)),
    mean = smooth.reduce((a, b) => a + b, 0) / width;
  let at = 0;
  for (let x = 0; x < width; x++) if (smooth[x]! > smooth[at]!) at = x;
  const level = mean + 0.5 * (smooth[at]! - mean);
  let a = at,
    b = at;
  while (smooth[(a - 1 + width) % width]! > level) a--;
  while (smooth[(b + 1) % width]! > level) b++;
  console.log(`  the Red Spot: ${(b - a) / per}° wide, ${(smooth[at]! / mean - 1).toFixed(3)} redder`);
  return (360 - (a + b + 1) / 2 / per) * DEG;
}

const HUBBLE = 'NASA, ESA, A. Simon (NASA GSFC), M. H. Wong (UC Berkeley) and the OPAL team';
let spot = 0;
const MAKERS: Partial<Record<PlanetName, () => Made>> = {
  jupiter() {
    const filters = hubble(32, 'jupiter', '2025a', [
      ['f395n', 395.5, 0.85],
      ['f467m', 468.2, 0.95],
      ['f502n', 501.0, 0.95],
      ['f631n', 630.4, 0.999],
      ['f658n', 658.4, 0.999],
    ]).map((f) => cleared(f, { margin: 3, seams: 45 }));
    spot = redSpot(filters[0]!, filters[3]!);
    const known = spotLongitude(instant(Date.UTC(2025, 11, 11, 11, 30)).tdbSec / 86400);
    console.log(`  its longitude: ${(spot / DEG).toFixed(2)}° W, by redSpot.ts ${(((known / DEG) % 360) + 360) % 360}`);
    return { face: 1024, graphic: true, filters, credit: HUBBLE };
  },
  saturn: () => ({
    face: 512,
    graphic: true,
    filters: hubble(33, 'saturn', '2026a', [
      ['f395n', 395.5, 0.4],
      ['f467m', 468.2, 0.86],
      ['f502n', 501.0, 0.65],
      ['f631n', 630.4, 0.8],
    ]).map((f) => cleared(f, { margin: 2.5, seams: -10, moons: 0.035 })),
    credit: HUBBLE,
  }),
  uranus: () => ({
    face: 128,
    graphic: true,
    filters: hubble(34, 'uranus', '2026a', [
      ['f467m', 468.2, 0.85],
      ['f547m', 544.7, 0.8],
      ['f657n', 656.7, 0.57],
    ]).map((f) => cleared(f, { margin: 8, even: true, smooth: 1.5 })),
    credit: HUBBLE,
  }),
  neptune: () => ({
    face: 256,
    graphic: true,
    filters: hubble(33, 'neptune', '2026a', [
      ['f467m', 468.2, 0.88],
      ['f547m', 544.7, 0.8],
      ['f657n', 656.7, 0.5],
    ]).map((f) => cleared(f, { margin: 5, upTo: 38, smooth: 1.5 })),
    credit: HUBBLE,
  }),
  mars() {
    const image = tiff(source(usgs('Mars_MGS_TES_Albedo_mosaic_global_7410m.tif'))),
      { width, height } = image;
    // From 0° E on. Beyond 87° nothing was seen.
    const data = image.data.map((_, i) => {
      const y = Math.floor(i / width),
        v = image.data[y * width + ((i + width / 2) % width)]!;
      return v > 0.02 && v < 1 && Math.abs(latitudeOf(y, height)) < 86.5 ? v : 0;
    });
    const albedo = cleared({ width, height, data, nm: 0, k: 0 }, { margin: 0 });
    return {
      face: 768,
      graphic: false,
      filters: marsColour(albedo).map(({ nm, k, of }) => ({
        ...albedo,
        nm,
        k,
        data: albedo.data.map((v, i) => of(v, latitudeOf(Math.floor(i / width), height))),
      })),
      credit: 'NASA/JPL/Arizona State University (MGS TES); NASA/STScI, J. F. Bell III (Hubble)',
    };
  },
};

/** Writes the image of a planet and tells what there is to know about it. */
async function write(name: PlanetName, { face, graphic, filters, credit }: Made) {
  const { width, height, taken } = filters[0]!,
    share = shares(
      filters.map((f) => f.nm),
      PLANET_REFLECTANCE[name],
    );
  // Every filter relative to its mean over the disc, as seen from above the equator.
  const relative = filters.map((f) => {
    let sum = 0,
      all = 0;
    for (let y = 0; y < height; y++) {
      const w = Math.cos(latitudeOf(y, height) * DEG) ** 2;
      for (let x = 0; x < width; x++) sum += w * f.data[y * width + x]!;
      all += w * width;
    }
    return f.data.map((v) => (v * all) / sum);
  });
  const channels = share.map((own) =>
    Float32Array.from({ length: width * height }, (_, i) => own.reduce((s, w, f) => s + w * relative[f]![i]!, 0)),
  );
  // V′ from the other three: least squares over the map, held near the mean of Y and Z where they do not tell.
  const normal = [0, 1, 2].map(() => [0, 0, 0]),
    right = [0, 0, 0],
    samples = Math.floor((width * height) / 97);
  for (let i = 0; i < width * height; i += 97)
    for (let r = 0; r < 3; r++) {
      right[r]! += channels[r]![i]! * channels[3]![i]!;
      for (let c = 0; c < 3; c++) normal[r]![c]! += channels[r]![i]! * channels[c]![i]!;
    }
  for (let r = 0; r < 3; r++) {
    normal[r]![r]! += 1e-4 * samples;
    right[r]! += 1e-4 * samples * [0, 0.5, 0.5][r]!;
  }
  const mix = solve(normal, right);
  let off = 0;
  for (let i = 0; i < width * height; i += 97)
    off = Math.max(off, Math.abs(mix.reduce((s, m, c) => s + m * channels[c]![i]!, 0) / channels[3]![i]! - 1));
  const top = channels.slice(0, 3).map((c) => 1.02 * Float32Array.from(c).sort()[Math.floor(0.9999 * c.length)]!);
  const rgba = new Uint8Array(4 * width * height);
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) {
      const v = Math.min(1, Math.max(0, channels[c]![i]! / top[c]!));
      rgba[4 * i + c] = Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
    }
    rgba[4 * i + 3] = 255;
  }
  const avif = await toAvif(rgba, width, height, { quality: 90, speed: 6 });
  const back = await sharp(avif).removeAlpha().raw().toBuffer();
  const error = [0, 0, 0];
  for (let i = 0; i < width * height; i++)
    for (let c = 0; c < 3; c++) error[c]! += (back[3 * i + c]! - rgba[4 * i + c]!) ** 2;
  writeFileSync(`${root}public/textures/${name}.avif`, avif);
  const law = share.map((own) => own.reduce((s, w, f) => s + w * filters[f]!.k, 0)),
    { radius } = PLANETS.find((p) => p.name === name)!,
    flat = radius[1] / radius[0];
  console.log(
    `${name}: ${width} × ${height}, ${(avif.length / 1024).toFixed(0)} kB, RMS error ${error.map((e) => Math.sqrt(e / (width * height)).toFixed(2)).join(' ')} codes; V′ from X, Y, Z within ${(100 * off).toFixed(1)} %; law ${law.map((k) => k.toFixed(3)).join(' ')}`,
  );
  const fixed = (v: readonly number[], n = 5) => `[${v.map((x) => Number(x.toPrecision(n))).join(', ')}]`;
  return `  ${name}: {
    file: 'textures/${name}.avif',
    face: ${face},
    stretch: ${graphic ? 1 / flat : flat},
    law: ${fixed(law)},
    scotopic: ${fixed(mix.map((m, c) => m * top[c]!))},${taken ? `\n    taken: '${taken}',` : ''}${name === 'jupiter' ? `\n    spot: ${spot.toFixed(4)},` : ''}
    credit: '${credit}',
  },`;
}

// ---------------------------------------------------------------- the rings
/** The Sun at one AU over a filter, erg s⁻¹ cm⁻² Å⁻¹. */
function sunlight(centre: number, width: number) {
  const table = fits(source([SUN, `https://archive.stsci.edu/hlsps/reference-atlases/cdbs/calspec/${SUN}`])).find(
      (u) => u.header.XTENSION === 'BINTABLE',
    )!,
    { header: h, bytes, at } = table;
  const sizes = { E: 4, D: 8, I: 2, J: 4 } as Record<string, number>;
  const columns = Array.from({ length: Number(h.TFIELDS) }, (_, i) => h['TFORM' + (i + 1)]!.replace(/^\d*/, '')[0]!);
  let sum = 0,
    all = 0,
    before = NaN;
  for (let r = 0; r < Number(h.NAXIS2); r++) {
    const o = at + r * Number(h.NAXIS1),
      number = (c: number) => {
        const from = o + columns.slice(0, c).reduce((s, f) => s + sizes[f]!, 0);
        return columns[c] === 'D' ? bytes.readDoubleBE(from) : bytes.readFloatBE(from);
      };
    const wave = number(0);
    if (Math.abs(wave - centre) < width / 2) {
      sum += number(1) * (wave - before);
      all += wave - before;
    }
    before = wave;
  }
  return sum / all;
}

async function rings() {
  const saturn = PLANETS.findIndex((p) => p.name === 'saturn'),
    equator = PLANETS[saturn]!.radius[0],
    INNER = 74000 / equator,
    OUTER = 137200 / equator;
  // The depth, from the transmission in each of the places at a slant of the light that is usual from the Earth.
  const DEPTHS = 2048,
    SLANT = 0.35,
    sums = new Float64Array(DEPTHS),
    counts = new Uint32Array(DEPTHS);
  const lines = readFileSync(
    source([RING_DEPTHS, 'https://pds-rings.seti.org/holdings/volumes/COUVIS_8xxx/COUVIS_8001/data/' + RING_DEPTHS]),
    'ascii',
  ).split(/\r?\n/);
  let opaque = 0;
  for (const line of lines) {
    const c = line.split(',').map(Number),
      place = Math.floor(((c[0]! / equator - INNER) / (OUTER - INNER)) * DEPTHS);
    if (!(place >= 0 && place < DEPTHS)) continue;
    // Where no light came through, the depth is at least the largest that would have been seen.
    const known = c[4]! >= 0 || c[4]! > -0.5;
    if (!known || c[4]! > c[5]!) opaque++;
    const depth = Math.max(0, known ? Math.min(c[4]!, c[5]!) : c[5]!);
    sums[place]! += Math.exp(-depth / SLANT);
    counts[place]!++;
  }
  const depth = Array.from(sums, (s, i) => (counts[i] ? -SLANT * Math.log(s / counts[i]!) : NaN));
  for (let i = 1; i < DEPTHS; i++) if (!Number.isFinite(depth[i]!)) depth[i] = depth[i - 1]!;
  console.log(`rings: ${lines.length} places, ${opaque} opaque, ${counts.filter((n) => !n).length} of ${DEPTHS} empty`);

  const manifest = JSON.parse(readFileSync(root + 'public/data/ephemeris/manifest.json', 'utf8')) as EphemerisManifest;
  const ephemeris = new Ephemeris(
    manifest,
    verified(async (id) => {
      const b = readFileSync(root + 'public/' + id);
      return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
    }),
  );
  const PLACES = 256,
    FILTERS = [
      { id: 'idg237oaq', nm: 395.5, width: 85, utc: Date.UTC(2018, 5, 6, 15, 46) },
      { id: 'idg237o9q', nm: 501.0, width: 65, utc: Date.UTC(2018, 5, 6, 15, 42) },
      { id: 'idg237omq', nm: 630.4, width: 58, utc: Date.UTC(2018, 5, 6, 16, 23) },
    ];
  const measured: Float64Array[] = [];
  let phase = 0;
  for (const { id, nm, width: wide, utc } of FILTERS) {
    const t = instant(utc);
    await ephemeris.prepare(t.tdbSec);
    const sky = observeSky(ephemeris, { latitude: 0, longitude: 0, height: 0 }, utc),
      p = sky.planets[saturn]!;
    phase = p.phaseAngle / DEG;
    const { width, height, data, header } = fitsImage(source(mast(id)));
    // The axes of the sky at the planet, on the axes of the body.
    const d = mul(transpose(sky.gcrsToEnu), p.direction),
      flat = Math.hypot(d[0], d[1]),
      east: Vec3 = [-d[1] / flat, d[0] / flat, 0],
      north: Vec3 = [-d[2] * (d[0] / flat), -d[2] * (d[1] / flat), flat],
      toBody = matmul(p.enuToBody, sky.gcrsToEnu),
      e = mul(toBody, east),
      n = mul(toBody, north),
      a = mul(toBody, d),
      s = mul(p.enuToBody, p.toSun);
    const cd = ['CD1_1', 'CD1_2', 'CD2_1', 'CD2_2'].map((k) => (Number(header[k]) * DEG) / p.angularRadius);
    const right = [0, 1, 2].map((i) => cd[0]! * e[i]! + cd[2]! * n[i]!) as Vec3,
      up = [0, 1, 2].map((i) => cd[1]! * e[i]! + cd[3]! * n[i]!) as Vec3;
    /** Where a pixel lies in the plane of the rings, from the centre of the planet. */
    const plane = (x: number, y: number): Vec3 => {
      const o = [0, 1, 2].map((i) => x * right[i]! + y * up[i]!) as Vec3,
        along = -o[2] / a[2];
      return [o[0] + along * a[0], o[1] + along * a[1], along];
    };
    const free = (q: Vec3) => {
      const r = Math.hypot(q[0], q[1]);
      // Neither before nor behind the globe, nor in its shadow, with a margin.
      const o = dot([q[0], q[1], 0], a),
        aside = Math.sqrt(Math.max(0, r * r - o * o)),
        os = q[0] * s[0] + q[1] * s[1],
        shade = Math.sqrt(Math.max(0, r * r - os * os));
      return aside > 1.06 && (os > 0 || shade > 1.06);
    };
    // The centre: where the light depends the most on the distance from the axis alone.
    const spread = (cx: number, cy: number) => {
      const sum = new Float64Array(96),
        squares = new Float64Array(96),
        number = new Uint32Array(96);
      for (let y = 0; y < height; y += 3)
        for (let x = 0; x < width; x += 3) {
          const q = plane(x - cx, y - cy),
            r = Math.hypot(q[0], q[1]);
          if (r < 1.3 || r > 2.4 || !free(q)) continue;
          const v = data[y * width + x]!;
          if (!Number.isFinite(v)) continue;
          const bin = Math.floor(((r - 1.3) / 1.1) * 96);
          sum[bin]! += v;
          squares[bin]! += v * v;
          number[bin]!++;
        }
      let all = 0,
        count = 0;
      for (let i = 0; i < 96; i++)
        if (number[i]) {
          all += squares[i]! - (sum[i]! * sum[i]!) / number[i]!;
          count += number[i]!;
        }
      return all / count;
    };
    let mx = 0,
      my = 0,
      lit = 0;
    const levels = data.filter((v) => Number.isFinite(v)).sort(),
      bright = 0.15 * levels[Math.floor(0.995 * levels.length)]!;
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        if (data[y * width + x]! > bright) {
          mx += x;
          my += y;
          lit++;
        }
    let best = [mx / lit, my / lit],
      least = spread(best[0]!, best[1]!);
    for (let step = 8; step > 0.03; step /= 2)
      for (let moved = true; moved;) {
        moved = false;
        for (const [dx, dy] of [
          [step, 0],
          [-step, 0],
          [0, step],
          [0, -step],
        ]) {
          const next = [best[0]! + dx!, best[1]! + dy!],
            v = spread(next[0]!, next[1]!);
          if (v < least) [best, least, moved] = [next, v, true];
        }
      }
    // I/F: 1 for a white Lambert surface under the same Sun.
    const pixel = (0.03962 / 206265) ** 2,
      unit = (Number(header.PHOTFLAM) / pixel) * Math.PI * (p.sunDistanceAu ** 2 / sunlight(10 * nm, wide));
    const sum = new Float64Array(PLACES),
      number = new Uint32Array(PLACES);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const q = plane(x - best[0]!, y - best[1]!),
          r = Math.hypot(q[0], q[1]),
          bin = Math.floor(((r - INNER) / (OUTER - INNER)) * PLACES);
        // Along the longer axis, where the rings are seen the widest.
        const o = dot([q[0], q[1], 0], a) / Math.hypot(a[0], a[1]);
        if (!(bin >= 0 && bin < PLACES) || !free(q) || Math.abs(o) > 0.5 * r) continue;
        const v = data[y * width + x]!;
        if (!Number.isFinite(v)) continue;
        sum[bin]! += v * unit;
        number[bin]!++;
      }
    const light = Float64Array.from(sum, (v, i) => v / Math.max(1, number[i]!));
    // The globe under the point that faces the observer, for comparison.
    const globe = data[Math.round(best[1]!) * width + Math.round(best[0]!)]! * unit;
    const eye = Math.abs(a[2]),
      sunward = s[2] * Math.sign(-a[2]);
    // What a unit of albedo would show through the same telescope, 1.8 pixels wide.
    const narrow = (0.077 / (p.angularRadius * 206265) / (OUTER - INNER)) * DEPTHS;
    const seen = Float64Array.from({ length: PLACES }, (_, i) => {
      const middle = ((i + 0.5) * DEPTHS) / PLACES;
      let got = 0,
        all = 0;
      for (let j = Math.max(0, Math.floor(middle - 2 * narrow)); j < Math.min(DEPTHS, middle + 2 * narrow); j++) {
        const w = Math.exp(-2.77 * ((j + 0.5 - middle) / narrow) ** 2);
        got += w * ringLight(depth[j]!, sunward, eye);
        all += w;
      }
      return got / all;
    });
    const albedo = light.map((v, i) => Math.min(12, v / Math.max(seen[i]!, 0.004)));
    measured.push(albedo);
    const show = (km: number) => {
      const i = Math.floor(((km / equator - INNER) / (OUTER - INNER)) * PLACES);
      return `${km / 1000}: ${light[i]!.toFixed(3)}/${albedo[i]!.toFixed(2)}`;
    };
    console.log(
      `rings ${nm} nm: centre ${best.map((v) => v.toFixed(2)).join(', ')}, spread ${Math.sqrt(least).toFixed(2)}, phase ${phase.toFixed(3)}°, sin of the eye ${eye.toFixed(4)} and the Sun ${sunward.toFixed(4)}, I/F of the globe ${globe.toFixed(3)}; I/F/albedo at 1000 km ${[80, 88, 95, 100, 105, 112, 116, 119.5, 124, 128, 132, 135.5].map((v) => show(1000 * v)).join(', ')}`,
    );
  }
  const share = shares(FILTERS.map((f) => f.nm));
  const DEPTH_UNIT = 2e-4,
    ALBEDO_UNIT = 2e-4;
  const bytes = new DataView(new ArrayBuffer(2 * (DEPTHS + 4 * PLACES)));
  const put = (i: number, v: number) => bytes.setUint16(2 * i, Math.min(65535, Math.max(0, Math.round(v))), true);
  depth.forEach((v, i) => put(i, v / DEPTH_UNIT));
  for (let i = 0; i < PLACES; i++)
    for (let c = 0; c < 4; c++)
      put(DEPTHS + 4 * i + c, share[c]!.reduce((s, w, f) => s + w * measured[f]![i]!, 0) / ALBEDO_UNIT);
  writeFileSync(root + 'public/textures/saturn-rings.bin', new Uint8Array(bytes.buffer));
  const globe = discAlbedo(PLANET_REFLECTANCE.saturn);
  return `/** The rings (planetSurface.ts), in equatorial radii: their optical depth from the light of β Centauri that Cassini saw through
 *  them on 18 August 2008 (Colwell et al. 2010), and their albedo × phase function from Hubble's images of 6 June 2018. */
export const SATURN_RINGS = {
  file: 'textures/saturn-rings.bin',
  inner: ${INNER},
  outer: ${OUTER},
  depths: ${DEPTHS},
  depthUnit: ${DEPTH_UNIT},
  albedoUnit: ${ALBEDO_UNIT},
  /** The phase angle of those images, degrees. */
  phase: ${phase.toFixed(3)},
  /** The mean reflectance of the globe's disc in X, Y, Z and V′ (planetData.ts). */
  globe: [${globe.map((v) => v.toFixed(4)).join(', ')}],
} as const;
`;
}

// ---------------------------------------------------------------- all of it
const PARTS = CACHE + 'parts/';
mkdirSync(PARTS, { recursive: true });
const names = process.argv.slice(2).length ? process.argv.slice(2) : [...Object.keys(MAKERS), 'rings'];
for (const name of names) {
  if (name === 'together') continue;
  const maker = MAKERS[name as PlanetName];
  if (!maker && name !== 'rings') throw new Error(`Unknown planet ${name}`);
  writeFileSync(PARTS + name, maker ? await write(name as PlanetName, maker()) : await rings());
}
const part = (name: string) => (existsSync(PARTS + name) ? readFileSync(PARTS + name, 'utf8') : '');
writeFileSync(
  root + 'src/physics/planetMapData.ts',
  `// Generated by tools/build-planet-maps.mts. Do not edit. Provenance: spec/planets.md.
import type { PlanetName } from '../astro/bodies.ts';
import type { RootId } from '../roots.ts';
import type { Channels } from './planetSurface.ts';

export interface PlanetMap {
  readonly file: RootId;
  /** Texels along an edge of the cube that the image is made into. */
  readonly face: number;
  /** tan(latitude in the image) over tan(latitude on the sphere that the pole's axis is stretched to). */
  readonly stretch: number;
  /** The exponent k of the law of reflection (planetSurface.ts) in X, Y, Z and V′. */
  readonly law: Channels;
  /** V′ of a place from the X, Y and Z of the image. */
  readonly scotopic: readonly [number, number, number];
  /** The day of a map of clouds, which are elsewhere on any other. */
  readonly taken?: string;
  /** System III west longitude of the Great Red Spot on the map, radians. */
  readonly spot?: number;
  readonly credit: string;
}

/** The planets whose surface has been mapped in visible light. Venus is not one of them: its clouds are even to the eye. */
export const PLANET_MAPS: Readonly<Partial<Record<PlanetName, PlanetMap>>> = {
${['mars', 'jupiter', 'saturn', 'uranus', 'neptune'].map(part).filter(Boolean).join('\n')}
};

${part('rings')}`,
);
