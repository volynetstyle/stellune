// What is known of a place, from services that answer a browser without a key: the height of the ground, the weather, the
// aerosol, the ozone, and places by their names. Nothing here is asked for before the reader chooses a place or real air
// (src/app/places/choose.ts, src/app/runtime/liveAir.ts).
//
// What leaves the device: a name that was typed, or coordinates on a grid of FINE (for the height of the ground alone)
// or COARSE degrees, without cookies and without the address of the page. What comes back is believed only as far as it
// is a number that such a thing can have.
import type { Site } from '../../astro/earth.ts';
import type { AtmosphereSettings } from '../../physics/atmosphere.ts';
import { measuredAir } from '../../physics/measuredAir.ts';

/** About a kilometre: a place is never known more closely. It moves the sky by 0.005° at most. */
export const FINE = 0.01;
/** About eleven kilometres, finer than the models of the air. */
export const COARSE = 0.1;
export const onGrid = (degrees: number, step: number) => Number((Math.round(degrees / step) * step).toFixed(2));

const PATIENCE = 8000;
const HOUR = 3_600_000,
  DAY = 24 * HOUR;
type Json = { readonly [key: string]: unknown };
const inside = (x: unknown): Json => (typeof x === 'object' && x !== null ? (x as Json) : {});
const list = (x: unknown): readonly unknown[] => (Array.isArray(x) ? x : []);
const within = (x: unknown, low: number, high: number) =>
  typeof x === 'number' && x >= low && x <= high ? x : undefined;

async function ask(address: string, about: Record<string, string | number>, signal?: AbortSignal): Promise<Json> {
  const query = new URLSearchParams(Object.entries(about).map(([key, value]) => [key, String(value)]));
  const patience = AbortSignal.timeout(PATIENCE);
  const response = await fetch(`${address}?${query}`, {
    signal: signal ? AbortSignal.any([signal, patience]) : patience,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok) throw new Error(`${new URL(address).host} answered ${response.status}`);
  return inside(await response.json());
}

// ---------------------------------------------------------------- the ground
/** The height of the ground above sea level, m (Copernicus DEM, 90 m), or undefined. */
export async function heightAt(latitude: number, longitude: number, signal?: AbortSignal) {
  const about = { latitude: onGrid(latitude, FINE), longitude: onGrid(longitude, FINE) };
  const height = within(
    list((await ask('https://api.open-meteo.com/v1/elevation', about, signal)).elevation)[0],
    -430,
    8850,
  );
  return height === undefined ? undefined : Math.round(height);
}

export interface Found extends Site {
  readonly name: string;
  /** Where that is, to tell places of one name apart. */
  readonly region: string;
}
/** Places by name (GeoNames). */
export async function placesNamed(name: string, signal?: AbortSignal): Promise<Found[]> {
  const answer = await ask(
    'https://geocoding-api.open-meteo.com/v1/search',
    { name, count: 6, language: 'en' },
    signal,
  );
  return list(answer.results).flatMap((one) => {
    const { name, admin1, country, ...at } = inside(one),
      latitude = within(at.latitude, -90, 90),
      longitude = within(at.longitude, -180, 180);
    if (typeof name !== 'string' || latitude === undefined || longitude === undefined) return [];
    const region = [admin1, country].filter((x) => typeof x === 'string' && x !== name).join(', ');
    return [{ name, region, latitude, longitude, height: Math.round(within(at.elevation, -430, 8850) ?? 0) }];
  });
}

// ---------------------------------------------------------------- the air
interface Series {
  readonly from: number;
  readonly values: readonly (number | undefined)[];
}
/** Means of the twelve months, 2001–2025, at the mean height of the ground of their cell. */
interface Months {
  readonly heightKm: number;
  readonly values: Readonly<Record<'depth' | 'pressure' | 'temperature' | 'ozone', readonly (number | undefined)[]>>;
}
export interface KnownAir {
  /** At the height of the site. */
  readonly pressure?: Series;
  readonly temperature?: Series;
  /** At the mean height of the ground around. */
  readonly depth?: Series;
  readonly ozone?: { readonly day: number; readonly value: number };
  readonly months?: Months;
}
export interface Air {
  readonly settings: AtmosphereSettings;
  /** What it is made of, in a line for the reader. */
  readonly note: string;
}

const hourly = (answer: Json, key: string, low: number, high: number, scale = 1, zero = 0): Series => {
  const { time, [key]: values } = inside(answer.hourly);
  const from = within(list(time)[0], 0, 1e11);
  if (from === undefined) throw new Error(`No hours of ${key}`);
  return {
    from: from * 1000,
    values: list(values).map((v) => {
      const x = within(v, low, high);
      return x === undefined ? undefined : x * scale + zero;
    }),
  };
};

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const POWER = 'https://power.larc.nasa.gov/api/temporal/';
const parameters = (answer: Json) => inside(inside(answer.properties).parameter);
const compact = (utcMs: number) => new Date(utcMs).toISOString().slice(0, 10).replaceAll('-', '');

/** All that the services know of the air of a place. Each may fail alone; rejects if all do. */
export async function knownAir(site: Site, signal?: AbortSignal, now = Date.now()): Promise<KnownAir> {
  const latitude = onGrid(site.latitude, COARSE),
    longitude = onGrid(site.longitude, COARSE),
    at = { latitude, longitude },
    days = { past_days: 2, forecast_days: 5, timezone: 'GMT', timeformat: 'unixtime' },
    power = { ...at, community: 'RE', format: 'JSON' };
  const weather = ask(
    'https://api.open-meteo.com/v1/forecast',
    { ...at, ...days, elevation: Math.max(0, Math.round(site.height)), hourly: 'temperature_2m,surface_pressure' },
    signal,
  );
  const aerosol = ask(
    'https://air-quality-api.open-meteo.com/v1/air-quality',
    { ...at, ...days, hourly: 'aerosol_optical_depth' },
    signal,
  ).then((answer) => hourly(answer, 'aerosol_optical_depth', 0, 10));
  const ozone = ask(
    POWER + 'daily/point',
    { ...power, parameters: 'TO3', start: compact(now - 14 * DAY), end: compact(now) },
    signal,
  ).then((answer) => {
    const known = Object.entries(inside(parameters(answer).TO3)).flatMap(([day, v]) => {
      const value = within(v, 60, 600),
        noon = Date.parse(`${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T12:00:00Z`);
      return value === undefined || !Number.isFinite(noon) ? [] : [{ day: noon, value }];
    });
    const last = known.sort((a, b) => a.day - b.day).at(-1);
    if (!last) throw new Error('No ozone');
    return last;
  });
  const months = ask(POWER + 'climatology/point', { ...power, parameters: 'AOD_55,PS,T2M,TO3' }, signal).then(
    (answer): Months => {
      const height = within(list(inside(answer.geometry).coordinates)[2], -430, 8850);
      if (height === undefined) throw new Error('No height of the months');
      const of = (key: string, low: number, high: number, scale = 1, zero = 0) => {
        const values = inside(parameters(answer)[key]);
        return MONTHS.map((month) => {
          const x = within(values[month], low, high);
          return x === undefined ? undefined : x * scale + zero;
        });
      };
      return {
        heightKm: Math.max(0, height) / 1000,
        values: {
          depth: of('AOD_55', 0, 10),
          pressure: of('PS', 30, 110, 1000),
          temperature: of('T2M', -95, 60, 1, 273.15),
          ozone: of('TO3', 60, 600),
        },
      };
    },
  );
  const all = [weather, aerosol, ozone, months] as const;
  const [w, a, o, m] = await Promise.allSettled(all);
  signal?.throwIfAborted();
  if ([w, a, o, m].every((r) => r.status === 'rejected')) throw new Error('No service answers');
  const value = <T>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : undefined);
  const series = (key: string, low: number, high: number, scale?: number, zero?: number) => {
    try {
      return w.status === 'fulfilled' ? hourly(w.value, key, low, high, scale, zero) : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    pressure: series('surface_pressure', 300, 1100, 100),
    temperature: series('temperature_2m', -95, 60, 1, 273.15),
    depth: value(a),
    ozone: value(o),
    months: value(m),
  };
}

const atHour = (series: Series | undefined, utcMs: number) => series?.values[Math.round((utcMs - series.from) / HOUR)];
/** Between the middles of two months. */
function inMonth(values: readonly (number | undefined)[] | undefined, utcMs: number) {
  if (!values) return undefined;
  const date = new Date(utcMs),
    x = date.getUTCMonth() + (date.getUTCDate() - 0.5) / 30.44 - 0.5,
    i = Math.floor(x);
  const a = values[(i + 12) % 12],
    b = values[(i + 1) % 12];
  return a === undefined || b === undefined ? undefined : a + (b - a) * (x - i);
}
/** The ozone of a day speaks for these around it. */
const OZONE_HOLDS = 8 * DAY;

/** The air at a moment: what is measured or forecast for it, and otherwise the means of the month. */
export function airAt(known: KnownAir, site: Site, utcMs: number): Air {
  const siteKm = Math.max(0, site.height) / 1000,
    { months } = known,
    said: string[] = [],
    means: string[] = [];
  const mean = (key: keyof Months['values'], name: string) => {
    const value = inMonth(months?.values[key], utcMs);
    if (value !== undefined && !means.includes(name)) means.push(name);
    return value;
  };

  let weather: Parameters<typeof measuredAir>[1]['weather'];
  const pressure = atHour(known.pressure, utcMs),
    temperature = atHour(known.temperature, utcMs);
  if (pressure !== undefined && temperature !== undefined) {
    weather = { heightKm: siteKm, pressure, temperature };
    said.push(`${Math.round(pressure / 100)} hPa, ${Math.round(temperature - 273.15)} °C`);
  } else {
    const p = mean('pressure', 'weather'),
      t = mean('temperature', 'weather');
    if (p !== undefined && t !== undefined) weather = { heightKm: months!.heightKm, pressure: p, temperature: t };
  }

  const now = atHour(known.depth, utcMs);
  if (now !== undefined) said.push(`aerosol ${now.toFixed(2)}`);
  const depth = now ?? mean('depth', 'aerosol');

  const day = known.ozone && Math.abs(utcMs - known.ozone.day) <= OZONE_HOLDS ? known.ozone : undefined;
  if (day) said.push(`ozone ${Math.round(day.value)} DU (${new Date(day.day).toISOString().slice(0, 10)})`);
  const ozone = day?.value ?? mean('ozone', 'ozone');

  const settings = measuredAir(siteKm, {
    weather,
    aerosol: depth === undefined ? undefined : { heightKm: months?.heightKm ?? siteKm, depth },
    ozone,
  });
  const parts = [
    said.length ? `At this hour: ${said.join(', ')}.` : '',
    means.length ? `Means of the month, 2001–2025: ${means.join(', ')}.` : '',
  ].filter(Boolean);
  return { settings, note: parts.join(' ') || 'Nothing is known of the air here. It is the clear standard one.' };
}
