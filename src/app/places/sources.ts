// What is known of a place and its air, from the services that src/services/ asks. Nothing here is asked for before the
// reader chooses a place or real air (src/app/places/choose.ts, src/app/runtime/liveAir.ts).
//
// What leaves the device: a name that was typed, or coordinates on a grid of FINE (for the height of the ground alone)
// or COARSE degrees.
import type { Site } from '../../astro/earth.ts';
import type { AtmosphereSettings } from '../../physics/atmosphere.ts';
import { measuredAir } from '../../physics/measuredAir.ts';
import { ask, type Answer } from '../../services/ask.ts';
import { AEROSOL, GROUND, MONTHS, NAMES, OZONE, WEATHER, type Found, type Months } from '../../services/services.ts';

/** About a kilometre: a place is never known more closely. It moves the sky by 0.005° at most. */
export const FINE = 0.01;
/** About eleven kilometres, finer than the models of the air. */
export const COARSE = 0.1;
export const onGrid = (degrees: number, step: number) => Number((Math.round(degrees / step) * step).toFixed(2));

const HOUR = 3_600_000,
  DAY = 24 * HOUR;

/** The height of the ground above sea level, m. */
export const heightAt = async (latitude: number, longitude: number, signal?: AbortSignal): Promise<number> =>
  (await ask(GROUND, { latitude: onGrid(latitude, FINE), longitude: onGrid(longitude, FINE) }, signal)).value;

export const placesNamed = async (name: string, signal?: AbortSignal): Promise<readonly Found[]> =>
  (await ask(NAMES, { name, count: 6, language: 'en' }, signal)).value;

interface Series {
  readonly from: number;
  readonly values: readonly (number | undefined)[];
}
export interface KnownAir {
  /** At the height of the site. */
  readonly pressure?: Series;
  readonly temperature?: Series;
  /** At the mean height of the ground around. */
  readonly depth?: Series;
  readonly ozone?: { readonly day: number; readonly value: number };
  readonly months?: Months;
  /** Of when it is, if a service did not answer now and gave some of it earlier. */
  readonly old?: number;
}
export interface Air {
  readonly settings: AtmosphereSettings;
  /** What it is made of, in a line for the reader. */
  readonly note: string;
}

const compact = (utcMs: number) => new Date(utcMs).toISOString().slice(0, 10).replaceAll('-', '');

/** All that the services know of the air of a place. Each may fail alone; rejects if all do. */
export async function knownAir(site: Site, signal?: AbortSignal, now = Date.now()): Promise<KnownAir> {
  const at = { latitude: onGrid(site.latitude, COARSE), longitude: onGrid(site.longitude, COARSE) },
    days = { past_days: 2, forecast_days: 5, timezone: 'GMT', timeformat: 'unixtime' },
    power = { ...at, community: 'RE', format: 'JSON' };
  const elevation = Math.max(0, Math.round(site.height));
  const [weather, aerosol, ozone, months] = await Promise.allSettled([
    ask(WEATHER, { ...at, ...days, elevation, hourly: 'temperature_2m,surface_pressure' }, signal),
    ask(AEROSOL, { ...at, ...days, hourly: 'aerosol_optical_depth' }, signal),
    ask(OZONE, { ...power, parameters: 'TO3', start: compact(now - 14 * DAY), end: compact(now) }, signal),
    ask(MONTHS, { ...power, parameters: 'AOD_55,PS,T2M,TO3' }, signal),
  ]);
  signal?.throwIfAborted();
  const answers = [weather, aerosol, ozone, months];
  if (answers.every((r) => r.status === 'rejected')) throw new Error('No service answers');
  const given = <T>(r: PromiseSettledResult<Answer<T>>) => (r.status === 'fulfilled' ? r.value : undefined);
  const hours = given(weather)?.value,
    haze = given(aerosol)?.value;
  const old = [given(weather), given(aerosol)].flatMap((a) => (a?.old ? [a.at] : []));
  return {
    pressure: hours && { from: hours.from, values: hours.values.surface_pressure },
    temperature: hours && { from: hours.from, values: hours.values.temperature_2m },
    depth: haze && { from: haze.from, values: haze.values.aerosol_optical_depth },
    ozone: given(ozone)?.value,
    months: given(months)?.value,
    old: old.length ? Math.min(...old) : undefined,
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
    said.length && known.old
      ? `The services do not answer now. This is from ${new Date(known.old).toISOString().slice(0, 16).replace('T', ' ')} UTC.`
      : '',
  ].filter(Boolean);
  return { settings, note: parts.join(' ') || 'Nothing is known of the air here. It is the clear standard one.' };
}
