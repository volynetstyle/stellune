// Against others: JPL Horizons, and the horizon that was measured in Edmonton. And the first Sun after the polar night. → JSON
import { writeFileSync } from 'node:fs';
import { sunElevation } from '../../src/app/timeline/daylight.ts';
import { DEG } from '../../src/astro/vec.ts';
import { crossings, DAY, LEVEL_DIP, MINUTE, noonOf, prepare, skyline, sunAt } from './lib.mts';

const SITES: [string, number, number, number][] = [
  ['Quito', -0.1807, -78.4678, 2850],
  ['La Paz', -16.4897, -68.1193, 3640],
  ['Denver', 39.7392, -104.9903, 1609],
  ['Addis Ababa', 9.03, 38.74, 2355],
  ['Kyiv', 50.4501, 30.5234, 179],
  ['Madrid', 40.4168, -3.7038, 657],
  ['Edmonton', 53.5262, -113.4872, 704],
  ['Singapore', 1.3521, 103.8198, 15],
  ['Johannesburg', -26.2041, 28.0473, 1753],
  ['Sydney', -33.8688, 151.2093, 20],
  ['Reykjavik', 64.1466, -21.9426, 30],
  ['Ushuaia', -54.8019, -68.303, 20],
];
const iso = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ');
async function horizons(latitude: number, longitude: number, metres: number, noon: number, horizon: 'TVH' | 'GEO') {
  const ask = {
    format: 'text',
    COMMAND: "'10'",
    OBJ_DATA: "'NO'",
    MAKE_EPHEM: "'YES'",
    EPHEM_TYPE: "'OBSERVER'",
    CENTER: "'coord@399'",
    COORD_TYPE: "'GEODETIC'",
    SITE_COORD: `'${longitude},${latitude},${metres / 1000}'`,
    START_TIME: `'${iso(noon - DAY / 2)}'`,
    STOP_TIME: `'${iso(noon + DAY / 2)}'`,
    STEP_SIZE: "'1m'",
    QUANTITIES: "'4'",
    APPARENT: "'REFRACTED'",
    R_T_S_ONLY: `'${horizon}'`,
  };
  for (let i = 1; ; i++) {
    const text = await fetch('https://ssd.jpl.nasa.gov/api/horizons.api?' + new URLSearchParams(ask)).then((r) => r.text()),
      table = /\$\$SOE([^]*)\$\$EOE/.exec(text)?.[1];
    if (table === undefined) {
      if (i === 4) throw new Error(text.slice(0, 500));
      await new Promise((resolve) => setTimeout(resolve, 2000 * i));
      continue;
    }
    const at = (letter: string) => {
      const line = table.split('\n').find((l) => new RegExp(`^ \\S+ \\d\\d:\\d\\d .${letter}`).test(l));
      return line && Date.parse(line.slice(1, 18).replace(/-(\w+)-/, ' $1 ') + ' UTC');
    };
    return { rise: at('r') || undefined, set: at('s') || undefined };
  }
}
/** One request at a time, as JPL asks. */
const against = [];
for (const [name, latitude, longitude, metres] of SITES)
  for (const date of ['2026-06-21', '2026-09-23']) {
    const sun = sunAt({ latitude, longitude, height: metres }),
      noon = noonOf(date, sun.site);
    await prepare(noon);
    for (const [horizon, apparent] of [
      ['TVH', sun.cardHorizon],
      ['GEO', 0],
    ] as const) {
      const ours = crossings(sun, noon, apparent),
        theirs = await horizons(latitude, longitude, metres, noon, horizon);
      for (const end of ['rise', 'set'] as const)
        against.push({
          name,
          latitude,
          date,
          horizon,
          of: end,
          ours: ours[end],
          theirs: theirs[end],
          minutes: ours[end] && theirs[end] ? (ours[end] - theirs[end]) / MINUTE : undefined,
        });
    }
  }

// 53°31′34″ N, 113°29′14″ W, the station on the roof at 704 m, over the azimuths of a year's sunrises and sunsets.
const [lat, lon, eye] = [53 + 31 / 60 + 34 / 3600, -(113 + 29 / 60 + 14 / 3600), 704],
  tilt = Math.asin(Math.sin(23.44 * DEG) / Math.cos(lat * DEG)) / DEG;
const azimuths: number[] = [];
for (let a = Math.ceil(90 - tilt); a <= 90 + tilt; a++) azimuths.push(a, 360 - a);
const edmonton = await Promise.all(azimuths.map(async (azimuth) => ({ azimuth, land: await skyline(lat, lon, eye, azimuth) })));
const roof = sunAt({ latitude: lat, longitude: lon, height: eye }),
  edmontonCard = { horizon: roof.cardHorizon, refractionAtLevel: roof.table.at(0) / DEG };

/** The first day on which the Sun is seen after the polar night. */
const POLAR: [string, number, number, number, string][] = [
  ['Tromso', 69.6492, 18.9553, 10, '2026-12-25'],
  ['Murmansk', 68.9585, 33.0827, 50, '2026-12-25'],
  ['Utqiagvik', 71.2906, -156.7886, 5, '2026-12-25'],
  ['Longyearbyen', 78.2232, 15.6267, 20, '2026-12-25'],
  ['Amundsen-Scott, South Pole', -89.99, 0, 2835, '2026-08-01'],
];
const polar = POLAR.map(([name, latitude, longitude, metres, from]) => {
  const sun = sunAt({ latitude, longitude, height: metres }),
    limb = (e: number) => e - sun.table.at(e * DEG) / DEG - 0.2666;
  const first = (edge: number) => {
    for (let t = Date.parse(from + 'T00:00:00Z'), end = t + 90 * DAY; t < end; t += 10 * MINUTE)
      if (sunElevation(t, sun.site) > edge) return new Date(t).toISOString().slice(0, 16) + 'Z';
    return undefined;
  };
  return { name, metres, card: first(limb(sun.cardHorizon)), tape: first(-50 / 60), level: first(limb(-LEVEL_DIP)) };
});
writeFileSync(process.argv[2]!, JSON.stringify({ against, edmonton, edmontonCard, polar }));
console.log(`${against.length} against Horizons, ${edmonton.length} azimuths of Edmonton`);
