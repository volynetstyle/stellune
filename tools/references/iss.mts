// References for the space station → tests/fixtures/iss.json, iss.sorb and iss-burn.oem.
//
//   node --experimental-strip-types tools/references/iss.mts
//
// 1. NASA's own word on its files: in the head of each stand the instant and the longitude of an ascending node, as its
//    software has them. The states around it must give the same.
// 2. JPL Horizons: the station (-125544) as vectors in the ICRF and as airless azimuth, elevation and range from three sites.
//    Horizons flies another trajectory than NASA's file, so each table is compared with the vectors of its own.
// 3. NASA's list of sightings for cities, and the days of the trajectory that it was made from.
// 4. The part of a file with an engine burn, as it is.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { clipPiece, NODE, packOrbit } from '../../src/astro/orbit.ts';
import { instant } from '../../src/astro/time.ts';
import { publicationDates, read, sightingsUrl, trajectoryUrl } from '../orbits/nasa.ts';
import { readOem } from '../orbits/oem.ts';

const IERS = 'https://datacenter.iers.org/products/eop/rapid/standard/finals2000A.data';
const finals = (await read(IERS))!
  .toString('latin1')
  .split('\n')
  .filter((l) => l.length > 68 && l[57] !== ' ')
  .map((l) => ({
    mjd: Number(l.slice(7, 15)),
    xp: Number(l.slice(18, 27)),
    yp: Number(l.slice(37, 46)),
    dut1: Number(l.slice(58, 68)),
  }));
/** UT1 − UTC, s, and the pole, arcsec. */
function eopAt(utcMs: number) {
  const mjd = utcMs / 86_400_000 + 40587;
  const i = finals.findIndex((r) => r.mjd > mjd);
  const a = finals[i - 1]!,
    b = finals[i]!,
    f = mjd - a.mjd;
  const mix = (k: 'dut1' | 'xp' | 'yp') => Number((a[k] + (b[k] - a[k]) * f).toFixed(7));
  return { dut1: mix('dut1'), xp: mix('xp'), yp: mix('yp') };
}
const oem = async (date: string) => (await read(trajectoryUrl(date)))!.toString('latin1');

// ---- 1. Ascending nodes ----
const NODES_FROM = '2022-06-01',
  NODES_OF = 12;
const withNodes = (await publicationDates()).filter((date) => date >= NODES_FROM);
const ascending = [];
for (let k = 0; k < NODES_OF; k++) {
  const date = withNodes[Math.round((k * (withNodes.length - 1)) / (NODES_OF - 1))]!;
  const text = await oem(date).catch(() => '');
  const line = /first asc\. node: EPOCH = (\S+) \$ ORBIT = \d+ \$ LAN\(DEG\) = (\S+)/.exec(text);
  if (!line) {
    console.log(`${date}: no ascending node in the head`);
    continue;
  }
  const utcMs = Date.parse(`${line[1]}Z`),
    tt = instant(utcMs).ttSec;
  const piece = readOem(text).pieces.find((p) => p.from <= tt && p.to >= tt);
  const part = piece && clipPiece(piece, tt - 60, tt + 60);
  if (!part) {
    console.log(`${date}: its ascending node is outside its states`);
    continue;
  }
  const { nodes } = part,
    rows = [];
  for (let i = 0; i < nodes.length; i += NODE) rows.push([...nodes.subarray(i, i + NODE)]);
  ascending.push({ publication: date, utc: line[1], longitudeDeg: Number(line[2]), nodes: rows });
}

// ---- 2. Horizons ----
const q = (v: string) => `'${v}'`;
async function horizons(params: Record<string, string>): Promise<string[][]> {
  const url = `https://ssd.jpl.nasa.gov/api/horizons.api?${new URLSearchParams({
    format: 'json',
    COMMAND: q('-125544'),
    MAKE_EPHEM: 'YES',
    OBJ_DATA: 'NO',
    CSV_FORMAT: 'YES',
    ...params,
  })}`;
  const { result } = JSON.parse((await read(url))!.toString()) as { result: string };
  const start = result.indexOf('$$SOE'),
    end = result.indexOf('$$EOE');
  if (start < 0 || end < 0) throw new Error(`Horizons: no ephemeris\n${result.slice(0, 2000)}`);
  return result
    .slice(start + 5, end)
    .trim()
    .split('\n')
    .map((line) => line.split(',').map((cell) => cell.trim()));
}
const DAY = '2026-12-30';
/** TT of a TDB that Horizons counts its vectors by: the inverse of instant(). */
function ttOfTdb(tdb: number) {
  let utcMs = Date.UTC(2000, 0, 1, 12) + (tdb - 69.184) * 1000;
  for (let i = 0; i < 3; i++) utcMs += (tdb - instant(utcMs).tdbSec) * 1000;
  // Milliseconds are too coarse for it: 1 ms is 8 m.
  const t = instant(utcMs);
  return t.ttSec + (tdb - t.tdbSec);
}
const vectors = await horizons({
  EPHEM_TYPE: 'VECTORS',
  CENTER: q('500@399'),
  REF_SYSTEM: 'ICRF',
  REF_PLANE: 'FRAME',
  OUT_UNITS: 'KM-S',
  VEC_TABLE: '2',
  START_TIME: q(`${DAY} 00:00`),
  STOP_TIME: q('2026-12-31 00:08'),
  STEP_SIZE: q('4 m'),
});
const horizonsNodes = vectors.map(([jd, , ...state]) => {
  // The Julian date has nine decimals, 0.1 ms; the steps are whole minutes.
  const tdb = Math.round((Number(jd) - 2451545) * 1440) * 60;
  return [ttOfTdb(tdb), ...state.slice(0, 6).map(Number)];
});
const SITES = {
  kyiv: { latitude: 50.4501, longitude: 30.5234, height: 179 },
  quito: { latitude: -0.1807, longitude: -78.4678, height: 2850 },
  tromso: { latitude: 69.6492, longitude: 18.9553, height: 10 },
};
const sites: Record<string, unknown> = {};
for (const [name, site] of Object.entries(SITES)) {
  const rows = await horizons({
    EPHEM_TYPE: 'OBSERVER',
    CENTER: q('coord@399'),
    COORD_TYPE: 'GEODETIC',
    SITE_COORD: q(`${site.longitude},${site.latitude},${site.height / 1000}`),
    START_TIME: q(`${DAY} 00:04`),
    STOP_TIME: q(`${DAY} 23:58`),
    STEP_SIZE: q('1 m'),
    TIME_DIGITS: 'FRACSEC',
    ANG_FORMAT: 'DEG',
    EXTRA_PREC: 'YES',
    APPARENT: 'AIRLESS',
    ELEV_CUT: q('0'),
    RANGE_UNITS: 'KM',
    QUANTITIES: q('4,20'),
  });
  // Date, two marks of the Sun and the Moon, azimuth, elevation, range, its rate. Where it is down a line says so.
  const samples = rows.flatMap((cells) => {
    const [when, , , azimuth, elevation, range] = cells;
    const utcMs = Date.parse(`${when!.replace(/-(\w{3})-/, ' $1 ')} UTC`);
    return Number.isFinite(utcMs) && range ? [[utcMs, Number(azimuth), Number(elevation), Number(range)]] : [];
  });
  console.log(`${name}: ${samples.length} places`);
  sites[name] = { site, samples };
}

// ---- 3. Sightings ----
const PUBLISHED = '2026-12-29',
  UNTIL = '2027-01-04T00:00:00';
/** WGS84, of the centre of each. NASA does not say which point of a city it has taken, or how high. Nairobi is
 *  not here: its passes go up to 4° higher or lower than NASA says, as if the place that it has taken were some 35 km away. */
const CITIES = [
  ['Austria', 'Vienna', 48.2085, 16.3721, 171],
  ['Australia', 'Sydney', -33.8688, 151.2093, 20],
  ['Italy', 'Rome', 41.8933, 12.4829, 21],
  ['Japan', 'Tokyo', 35.6895, 139.6917, 40],
  ['Mexico', 'Mexico_City', 19.4326, -99.1332, 2240],
  ['Hungary', 'Budapest', 47.4979, 19.0402, 105],
  ['United_Kingdom', 'London', 51.5074, -0.1278, 11],
  ['Canada', 'Toronto', 43.6532, -79.3832, 76],
  ['Ukraine', 'Kiev', 50.4501, 30.5234, 179],
  ['Poland', 'Warsaw', 52.2297, 21.0122, 100],
  ['France', 'Paris', 48.8566, 2.3522, 35],
  ['Spain', 'Madrid', 40.4168, -3.7038, 667],
  ['Ecuador', 'Quito', -0.1807, -78.4678, 2850],
  ['Singapore', 'Singapore', 1.2897, 103.8501, 15],
  ['New_Zealand', 'Wellington', -41.2866, 174.7756, 13],
] as const;
const lists: string[] = [];
for (const list of ['INT01', 'INT02', 'INT03', 'INT04', 'INT05'])
  lists.push((await read(sightingsUrl(PUBLISHED, `XMLsightingData_cities${list}.xml`)))!.toString('latin1'));
const orbit = readOem(await oem(PUBLISHED));
const last = instant(Date.parse(`${UNTIL}Z`)).ttSec;
const countries = new Set<string>();
const sightings = [];
for (const entry of lists.join('').matchAll(/<visible_pass>(.*?)<\/visible_pass>/g)) {
  const of = (name: string) =>
    (new RegExp(`<${name}>(.*?)</${name}>`).exec(entry[1]!)?.[1] ?? '').replaceAll('&lt;', '<').trim();
  countries.add(of('country'));
  const city = CITIES.find(([country, name]) => country === of('country').replaceAll(' ', '_') && name === of('city'));
  const utcMs = Date.parse(`${of('utc_date')} ${of('utc_time')} UTC`);
  if (!city || of('spacecraft') !== 'ISS' || instant(utcMs).ttSec > last - 1200) continue;
  sightings.push({
    city: city[1],
    utc: new Date(utcMs).toISOString(),
    minutes: of('duration_minutes'),
    highest: Number(of('max_elevation')),
    enters: of('enters'),
    exits: of('exits'),
  });
}
console.log(`${sightings.length} sightings of ${new Set(sightings.map((s) => s.city)).size} cities`);
if (!sightings.length) console.log([...countries].join(' '));
const days = packOrbit(orbit.pieces.flatMap((piece) => clipPiece(piece, -Infinity, last) ?? []));

// ---- 4. The burn of 2026-07-01, 21:04:00 to 21:13:10.261 ----
const BURN = '2026-06-24',
  [A, B] = ['2026-07-01T19:04:00.000', '2026-07-01T23:13:10.261'];
const text = (await oem(BURN)).replaceAll('\r', '');
const burn = text
  .split('\n')
  .filter((line) => !/^\d{4}-/.test(line) || (line.slice(0, 23) >= A! && line.slice(0, 23) <= B!))
  .join('\n');
const states = burn.split('\n').filter((line) => /^\d{4}-/.test(line));
const excerpt = burn
  .replace(/^((?:USE?ABLE_)?START_TIME\s*= ).*$/gm, `$1${states[0]!.slice(0, 23)}`)
  .replace(/^((?:USE?ABLE_)?STOP_TIME\s*= ).*$/gm, `$1${states.at(-1)!.slice(0, 23)}`)
  .replace(
    'META_STOP\n',
    `META_STOP\n\nCOMMENT Of the publication of ${BURN} only the states around the burn; START and STOP are theirs.\n`,
  );
readOem(excerpt);

const fixture = (name: string) => new URL(`../../tests/fixtures/${name}`, import.meta.url);
writeFileSync(fixture('iss-burn.oem'), excerpt);
writeFileSync(fixture('iss.sorb'), new Uint8Array(days));
writeFileSync(
  fixture('iss.json'),
  `${JSON.stringify(
    {
      fetched: new Date().toISOString(),
      conventions:
        'nodes: [TT seconds past J2000, x, y, z km, vx, vy, vz km/s]. eop: UT1 − UTC (s) and the pole (arcsec) from ' +
        `${IERS}. ascending: the first ascending node in the head of a NASA file, UTC and east longitude, and the states ` +
        'of that file around it, EME2000. horizons: JPL Horizons -125544, vectors from the geocentre in the ICRF, and from ' +
        'each site (WGS84; degrees, metres) samples of [UTC ms, azimuth°, elevation°, range km], apparent, airless. ' +
        'sightings: of NASA’s list for cities, whose coordinates are ours; the trajectory it was made from is iss.sorb.',
      ascending,
      horizons: {
        eop: [0, 12, 24].map((h) => eopAt(Date.parse(`${DAY}T00:00:00Z`) + h * 3_600_000)),
        nodes: horizonsNodes,
        sites,
      },
      cities: Object.fromEntries(
        CITIES.map(([, name, latitude, longitude, height]) => [name, { latitude, longitude, height }]),
      ),
      sightings: {
        publication: PUBLISHED,
        sha256: createHash('sha256').update(new Uint8Array(days)).digest('hex'),
        list: sightings,
      },
    },
    null,
    1,
  ).replace(/\[\s+([-\d.,e\s]+?)\s+\]/g, (_, row: string) => `[${row.replace(/\s+/g, ' ')}]`)}\n`,
);
console.log('tests/fixtures/iss.json, iss.sorb, iss-burn.oem');
