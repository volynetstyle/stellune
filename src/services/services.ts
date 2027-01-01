// The services outside the site: where each is, how long its answers are good for, and how one is read. They are the only
// addresses that the planetarium may connect to besides its own (the policy in src/layouts/Document.astro is made from this list).
// How they are asked: src/services/ask.ts.
//
// What comes back is believed only as far as it is a number that such a thing can have, also when it comes from the device.

const HOUR = 3_600_000,
  DAY = 24 * HOUR;

export interface Service<T> {
  readonly address: string;
  /** An answer younger than this, ms, is not asked for again. */
  readonly fresh: number;
  /** One up to this age stands in for a new one that does not come. */
  readonly holds: number;
  /** Kept on the device until the reader forgets the place. Otherwise it is gone with the page. */
  readonly kept: boolean;
  /** What of the question changes with the day. An answer is found again without it. */
  readonly days?: (now: number) => Readonly<Record<string, string>>;
  /** Throws if there is nothing of use in it: such an answer is neither used nor kept. */
  readonly read: (json: unknown) => T;
}

type Json = { readonly [key: string]: unknown };
const inside = (x: unknown): Json => (typeof x === 'object' && x !== null ? (x as Json) : {});
const list = (x: unknown): readonly unknown[] => (Array.isArray(x) ? x : []);
const within = (x: unknown, low: number, high: number) =>
  typeof x === 'number' && x >= low && x <= high ? x : undefined;
type Known = number | undefined;
/** Those that can be, in other units. */
const scaled = (values: readonly unknown[], low: number, high: number, scale = 1, zero = 0): readonly Known[] =>
  values.map((v) => {
    const x = within(v, low, high);
    return x === undefined ? undefined : x * scale + zero;
  });
const some = (values: readonly Known[]) => values.some((x) => x !== undefined);

// ---------------------------------------------------------------- the ground
/** The height above sea level, m (Copernicus DEM, 90 m). It is asked for with the finer position, so it is not kept. */
export const GROUND: Service<number> = {
  address: 'https://api.open-meteo.com/v1/elevation',
  fresh: DAY,
  holds: DAY,
  kept: false,
  read(json) {
    const height = within(list(inside(json).elevation)[0], -430, 8850);
    if (height === undefined) throw new Error('No height');
    return Math.round(height);
  },
};

export interface Found {
  readonly name: string;
  /** Where that is, to tell places of one name apart. */
  readonly region: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly height: number;
}
/** Places by name (GeoNames). What a reader searched for is not kept. */
export const NAMES: Service<readonly Found[]> = {
  address: 'https://geocoding-api.open-meteo.com/v1/search',
  fresh: DAY,
  holds: DAY,
  kept: false,
  read: (json) =>
    list(inside(json).results).flatMap((one) => {
      const { name, admin1, country, ...at } = inside(one),
        latitude = within(at.latitude, -90, 90),
        longitude = within(at.longitude, -180, 180);
      if (typeof name !== 'string' || latitude === undefined || longitude === undefined) return [];
      const region = [admin1, country].filter((x) => typeof x === 'string' && x !== name).join(', ');
      return [{ name, region, latitude, longitude, height: Math.round(within(at.elevation, -430, 8850) ?? 0) }];
    }),
};

// ---------------------------------------------------------------- the air
/** Hour by hour, from the first one. */
interface Hours<K extends string> {
  readonly from: number;
  readonly values: Readonly<Record<K, readonly Known[]>>;
}
function hours<K extends string>(json: unknown, columns: Record<K, (values: readonly unknown[]) => readonly Known[]>) {
  const { time, ...found } = inside(inside(json).hourly);
  const from = within(list(time)[0], 0, 1e11);
  const values = Object.fromEntries(
    Object.entries<(typeof columns)[K]>(columns).map(([key, read]) => [key, read(list(found[key]))]),
  ) as Record<K, readonly Known[]>;
  if (from === undefined || !Object.values<readonly Known[]>(values).some(some)) throw new Error('No hours');
  return { from: from * 1000, values };
}

/** Pressure, Pa, and temperature, K, at the height asked for. */
export const WEATHER: Service<Hours<'surface_pressure' | 'temperature_2m'>> = {
  address: 'https://api.open-meteo.com/v1/forecast',
  fresh: HOUR,
  // Its hours go on for five days.
  holds: 5 * DAY,
  kept: true,
  read: (json) =>
    hours(json, {
      surface_pressure: (values) => scaled(values, 300, 1100, 100),
      temperature_2m: (values) => scaled(values, -95, 60, 1, 273.15),
    }),
};
/** Aerosol at 550 nm above the mean height of the ground around (CAMS). */
export const AEROSOL: Service<Hours<'aerosol_optical_depth'>> = {
  address: 'https://air-quality-api.open-meteo.com/v1/air-quality',
  fresh: HOUR,
  holds: 5 * DAY,
  kept: true,
  read: (json) => hours(json, { aerosol_optical_depth: (values) => scaled(values, 0, 10) }),
};

const POWER = 'https://power.larc.nasa.gov/api/temporal/';
const compact = (utcMs: number) => new Date(utcMs).toISOString().slice(0, 10).replaceAll('-', '');
const parameters = (json: unknown) => inside(inside(inside(json).properties).parameter);

/** The last day of measured ozone, DU, and its noon. */
export const OZONE: Service<{ readonly day: number; readonly value: number }> = {
  address: POWER + 'daily/point',
  // A new day comes once a day, some three days late.
  fresh: 12 * HOUR,
  holds: 8 * DAY,
  kept: true,
  days: (now) => ({ start: compact(now - 14 * DAY), end: compact(now) }),
  read(json) {
    const last = Object.entries(inside(parameters(json).TO3))
      .flatMap(([day, v]) => {
        const value = within(v, 60, 600),
          noon = Date.parse(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T12:00:00Z`);
        return value === undefined || !Number.isFinite(noon) ? [] : [{ day: noon, value }];
      })
      .sort((a, b) => a.day - b.day)
      .at(-1);
    if (!last) throw new Error('No ozone');
    return last;
  },
};

const MONTHS_OF = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** Means of the twelve months, 2001–2025, at the mean height of the ground of their cell. */
export interface Months {
  readonly heightKm: number;
  readonly values: Readonly<Record<'depth' | 'pressure' | 'temperature' | 'ozone', readonly Known[]>>;
}
export const MONTHS: Service<Months> = {
  address: POWER + 'climatology/point',
  // A year is added to it once a year.
  fresh: 60 * DAY,
  holds: 365 * DAY,
  kept: true,
  read(json) {
    const height = within(list(inside(inside(json).geometry).coordinates)[2], -430, 8850);
    const of = (key: string, low: number, high: number, scale?: number, zero?: number) => {
      const values = inside(parameters(json)[key]);
      return scaled(
        MONTHS_OF.map((month) => values[month]),
        low,
        high,
        scale,
        zero,
      );
    };
    const values = {
      depth: of('AOD_55', 0, 10),
      pressure: of('PS', 30, 110, 1000),
      temperature: of('T2M', -95, 60, 1, 273.15),
      ozone: of('TO3', 60, 600),
    };
    if (height === undefined || !Object.values(values).some(some)) throw new Error('No months');
    return { heightKm: Math.max(0, height) / 1000, values };
  },
};

/** The archive of Gaia DR4 (archive.ts). It learns which part of the sky is looked at closely, and nothing of the place. */
export const GAIA = 'https://cdn.gea.esac.esa.int';
/** The way of the space station, kept by this project (orbits.ts). It learns which weeks are wanted, and nothing of the place. */
export const ORBITS = 'https://raw.githubusercontent.com/volynetstyle/stellune/data/orbits/';

/** All that the planetarium's scripts may connect to outside its own site. */
export const ORIGINS = [
  ...new Set([GROUND, NAMES, WEATHER, AEROSOL, OZONE, MONTHS].map((s) => new URL(s.address).origin)),
  GAIA,
  new URL(ORBITS).origin,
];
