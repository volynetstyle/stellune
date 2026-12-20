// Reference data from JPL Horizons (https://ssd.jpl.nasa.gov/api/horizons.api) → tests/fixtures/horizons.json.
//
//   node --experimental-strip-types tools/references/horizons.mts
//
// Topocentric observer tables from geodetic sites (WGS84, east longitude, height in km) for the Sun, the Moon and
// the planets at fixed UTC instants, Horizons quantities:
//    4 apparent azimuth and elevation (airless, and refracted near sunrise)   7 local apparent sidereal time
//    9 apparent magnitude                                                     10 illuminated fraction
//   13 angular diameter                                                       20 observer range
//   30 ΔT = TDB − UT (here UT is UTC: it carries no Earth rotation)
// Horizons is independent of this code: its own ephemeris (DE441), Earth orientation from IERS EOP, IAU 2006/2000A,
// and the Mallama & Hilton (2018) planet magnitudes.
//
// Earth rotation for each instant comes from the IERS rapid service (finals2000A, Bulletin A): UT1 − UTC and polar
// motion, linearly interpolated between days. The tests run with that DUT1; Horizons' sidereal time cross-checks it.
import { writeFileSync } from 'node:fs';

const API = 'https://ssd.jpl.nasa.gov/api/horizons.api';
const SITES = {
  kyiv: { latitudeDeg: 50.4501, longitudeDeg: 30.5234, heightKm: 0.179 },
  quito: { latitudeDeg: -0.1807, longitudeDeg: -78.4678, heightKm: 2.85 },
  tromso: { latitudeDeg: 69.6492, longitudeDeg: 18.9553, heightKm: 0.01 },
};
const BODIES = {
  sun: '10',
  moon: '301',
  mercury: '199',
  venus: '299',
  mars: '499',
  jupiter: '599',
  saturn: '699',
  uranus: '799',
  neptune: '899',
};
/** Spread over two years, every hour of the day and every lunar phase. */
const INSTANTS = [
  '2026-01-15T03:17:00Z',
  '2026-02-28T21:42:00Z',
  '2026-04-09T11:05:00Z',
  '2026-05-23T16:51:00Z',
  '2026-07-04T07:33:00Z',
  '2026-08-28T22:00:00Z',
  '2026-10-11T01:26:00Z',
  '2026-11-30T13:58:00Z',
  '2027-01-21T18:12:00Z',
  '2027-03-22T05:47:00Z',
  '2027-06-14T09:39:00Z',
  '2027-09-30T19:21:00Z',
];
/** Sunrise windows at Kyiv for the refraction comparison (UTC, 2-minute steps). */
const SUNRISES: [string, string][] = [
  ['2026-03-20T03:44', '2026-03-20T04:40'],
  ['2026-06-21T01:32', '2026-06-21T02:28'],
  ['2026-12-21T05:40', '2026-12-21T06:36'],
];

const IERS = 'https://datacenter.iers.org/products/eop/rapid/standard/finals2000A.data';
const finals = (await (await fetch(IERS)).text())
  .split('\n')
  .filter((l) => l.length > 68 && l[57] !== ' ')
  .map((l) => ({
    mjd: Number(l.slice(7, 15)),
    xp: Number(l.slice(18, 27)),
    yp: Number(l.slice(37, 46)),
    dut1: Number(l.slice(58, 68)),
    kind: l[57]!,
  }));
function earthRotation(iso: string) {
  const mjd = Date.parse(iso) / 86_400_000 + 40587;
  const i = finals.findIndex((r) => r.mjd > mjd);
  const a = finals[i - 1]!,
    b = finals[i]!,
    f = mjd - a.mjd;
  if (b.mjd - a.mjd !== 1) throw new Error(`IERS: no data around ${iso}`);
  // A leap second between the two days would show as a 1 s step in UT1 − UTC; none falls in these years.
  const lerp = (x: number, y: number) => x + (y - x) * f;
  return {
    dut1: lerp(a.dut1, b.dut1),
    xpArcsec: lerp(a.xp, b.xp),
    ypArcsec: lerp(a.yp, b.yp),
    predicted: a.kind === 'P' || b.kind === 'P',
  };
}

const jd = (iso: string) => Date.parse(iso) / 86_400_000 + 2440587.5;
const q = (v: string) => `'${v}'`;

async function horizons(params: Record<string, string>): Promise<Record<string, string>[]> {
  const url = `${API}?${new URLSearchParams({
    format: 'json',
    MAKE_EPHEM: 'YES',
    OBJ_DATA: 'NO',
    EPHEM_TYPE: 'OBSERVER',
    CSV_FORMAT: 'YES',
    ANG_FORMAT: 'DEG',
    EXTRA_PREC: 'YES',
    TIME_DIGITS: 'SECONDS',
    CENTER: q('coord@399'),
    COORD_TYPE: 'GEODETIC',
    ...params,
  })}`;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url);
    if (response.ok) {
      const { result } = (await response.json()) as { result: string };
      const start = result.indexOf('$$SOE'),
        end = result.indexOf('$$EOE');
      if (start < 0 || end < 0) throw new Error(`Horizons: no ephemeris\n${result.slice(0, 2000)}`);
      const headerLine = result
        .slice(0, start)
        .trim()
        .split('\n')
        .filter((l) => l.includes(','))
        .at(-1)!;
      const header = headerLine.split(',').map((h) => h.trim());
      return result
        .slice(start + 5, end)
        .trim()
        .split('\n')
        .map((line) => {
          const cells = line.split(',').map((c) => c.trim());
          return Object.fromEntries(header.map((h, i) => [h, cells[i] ?? '']));
        });
    }
    if (attempt >= 4) throw new Error(`Horizons ${response.status}: ${await response.text()}`);
    await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
  }
}

const number = (row: Record<string, string>, key: string) => {
  const name = Object.keys(row).find((k) => k.startsWith(key));
  const v = name === undefined ? NaN : Number(row[name]);
  return Number.isFinite(v) ? v : null;
};

const sites: Record<string, unknown> = {};
for (const [siteName, site] of Object.entries(SITES)) {
  const siteCoord = q(`${site.longitudeDeg},${site.latitudeDeg},${site.heightKm}`);
  const samples = INSTANTS.map((utc) => ({
    utc,
    earthRotation: earthRotation(utc),
    bodies: {} as Record<string, unknown>,
    lastHours: 0,
    deltaT: 0,
  }));
  for (const [body, id] of Object.entries(BODIES)) {
    const rows = await horizons({
      COMMAND: q(id),
      SITE_COORD: siteCoord,
      TLIST_TYPE: 'JD',
      TIME_TYPE: 'UT',
      TLIST: INSTANTS.map((t) => q(jd(t).toFixed(9))).join(' '),
      QUANTITIES: q('4,7,9,10,13,20,30'),
      APPARENT: 'AIRLESS',
    });
    if (rows.length !== INSTANTS.length) throw new Error(`${siteName} ${body}: ${rows.length} rows`);
    rows.forEach((row, i) => {
      const s = samples[i]!;
      s.bodies[body] = {
        azimuthDeg: number(row, 'Azi'),
        elevationDeg: number(row, 'Elev'),
        magnitude: number(row, 'APmag'),
        illuminatedPercent: number(row, 'Illu%'),
        diameterArcsec: number(row, 'Ang-diam'),
        rangeAu: number(row, 'delta'),
      };
      s.lastHours = number(row, 'L_Ap_Sid_Time')!;
      s.deltaT = number(row, 'TDB-UT')!;
    });
    console.log(`${siteName} ${body}`);
  }
  sites[siteName] = { site, samples };
}

const kyiv = SITES.kyiv;
const sunrise: Record<string, unknown>[] = [];
for (const [start, stop] of SUNRISES) {
  const common = {
    COMMAND: q('10'),
    SITE_COORD: q(`${kyiv.longitudeDeg},${kyiv.latitudeDeg},${kyiv.heightKm}`),
    START_TIME: q(start),
    STOP_TIME: q(stop),
    STEP_SIZE: q('2 m'),
    QUANTITIES: q('4,30'),
  };
  const airless = await horizons({ ...common, APPARENT: 'AIRLESS' });
  const refracted = await horizons({ ...common, APPARENT: 'REFRACTED' });
  airless.forEach((row, i) => {
    const utc = new Date(`${row[Object.keys(row)[0]!]} UTC`.replace(/-(\w{3})-/, ' $1 ')).toISOString();
    sunrise.push({
      utc,
      dut1: earthRotation(utc).dut1,
      airlessElevationDeg: number(row, 'Elev'),
      refractedElevationDeg: number(refracted[i]!, 'Elev'),
      deltaT: number(row, 'TDB-UT'),
    });
  });
}

writeFileSync(
  new URL('../../tests/fixtures/horizons.json', import.meta.url),
  JSON.stringify(
    {
      source: API,
      fetched: new Date().toISOString(),
      conventions:
        'Topocentric, geodetic WGS84 sites (east longitude, height km). Azimuth from north toward east, degrees. ' +
        'Bodies: airless apparent (quantity 4), magnitude (9), illuminated % (10), angular diameter arcsec (13), range au (20). ' +
        'Per sample: local apparent sidereal time, hours (7), ΔT = TDB − UT1, seconds (30). ' +
        'sunrise: the Sun at Kyiv, airless and refracted elevation (Horizons standard refraction), 2-minute steps. ' +
        `earthRotation: UT1 − UTC (s) and polar motion (arcsec) from ${IERS}, P = Bulletin A prediction.`,
      sites,
      sunrise,
    },
    null,
    1,
  ),
);
console.log('tests/fixtures/horizons.json');
