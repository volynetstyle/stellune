import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { remembered } from '../src/app/places/places.ts';
import { airAt, heightAt, knownAir, placesNamed } from '../src/app/places/sources.ts';
import { CLEAR_SKY } from '../src/physics/atmosphere.ts';
import { permit } from '../src/services/ask.ts';

const NOW = Date.UTC(2026, 11, 28, 17),
  HOUR = 3_600_000;
const SITE = { latitude: 48.12345, longitude: 24.56789, height: 300 };
const months = (value: number) =>
  Object.fromEntries(
    ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC', 'ANN'].map((m, i) => [
      m,
      value * (1 + i / 100),
    ]),
  );
const time = Array.from({ length: 168 }, (_, i) => Date.UTC(2026, 11, 26) / 1000 + 3600 * i);
const ANSWERS: Record<string, unknown> = {
  '/v1/elevation': { elevation: [301.6] },
  '/v1/forecast': {
    hourly: { time, temperature_2m: time.map(() => 10), surface_pressure: time.map(() => 985) },
  },
  '/v1/air-quality': { hourly: { time, aerosol_optical_depth: time.map((_, i) => (i === 65 ? 0.07 : null)) } },
  '/api/temporal/daily/point': {
    properties: { parameter: { TO3: { 20261224: 280.1, 20261225: 274.81, 20261226: -999, 20261227: -999 } } },
  },
  '/api/temporal/climatology/point': {
    geometry: { coordinates: [24.6, 48.1, 420.5] },
    properties: { parameter: { AOD_55: months(0.2), PS: months(96), T2M: months(9), TO3: months(330) } },
  },
};
/** Answers as the services do, but for those that fail. Returns what was asked. */
function services(...failing: string[]) {
  const asked: { url: URL; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', (address: string, init: RequestInit) => {
    const url = new URL(address);
    asked.push({ url, init });
    const answer = ANSWERS[url.pathname];
    return Promise.resolve(
      failing.includes(url.pathname) || !answer ? new Response(null, { status: 503 }) : Response.json(answer),
    );
  });
  return asked;
}
beforeEach(() => permit(true));
afterEach(() => {
  permit(false);
  vi.unstubAllGlobals();
});

it('tells the services no more of a place than its area, and nothing of the reader', async () => {
  const asked = services();
  await heightAt(SITE.latitude, SITE.longitude);
  await knownAir(SITE, undefined, NOW);
  expect(asked).toHaveLength(5);
  for (const { url, init } of asked) {
    const fine = url.pathname === '/v1/elevation';
    expect(url.searchParams.get('latitude')).toBe(fine ? '48.12' : '48.1');
    expect(url.searchParams.get('longitude')).toBe(fine ? '24.57' : '24.6');
    expect(url.href).not.toContain('48.123');
    expect(url.protocol).toBe('https:');
    expect(init).toMatchObject({
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      redirect: 'error',
    });
  }
});

it('takes the air of the hour, the last ozone, and otherwise the means of the month', async () => {
  services();
  const known = await knownAir(SITE, undefined, NOW);
  const now = airAt(known, SITE, NOW);
  expect(now.settings.ozone).toBe(275);
  expect(now.note).toBe('At this hour: 985 hPa, 10 °C, aerosol 0.07, ozone 275 DU (2026-12-25).');
  // An hour that the aerosol is not known for.
  expect(airAt(known, SITE, NOW - 3 * HOUR).note).toContain('Means of the month, 2001–2025: aerosol.');
  // The eclipse of 1999.
  const then = airAt(known, SITE, Date.UTC(1999, 7, 11, 11));
  expect(then.note).toBe('Means of the month, 2001–2025: weather, aerosol, ozone.');
  expect(then.settings.ozone).toBe(355);
  // The turn of the year is between December and January.
  expect(airAt(known, SITE, Date.UTC(1999, 0, 1)).settings.ozone).toBe(350);
});

it('does with those that answer', async () => {
  services('/v1/forecast', '/api/temporal/climatology/point', '/api/temporal/daily/point');
  const { settings, note } = airAt(await knownAir(SITE, undefined, NOW), SITE, NOW);
  expect(settings).toMatchObject({ pressure: CLEAR_SKY.pressure, ozone: CLEAR_SKY.ozone });
  expect(note).toBe('At this hour: aerosol 0.07.');
  permit(false);
  permit(true);
  services(...Object.keys(ANSWERS));
  await expect(knownAir(SITE, undefined, NOW)).rejects.toThrow('No service answers');
});

it('says so when the air is of an earlier answer', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  try {
    services();
    await knownAir(SITE, undefined, NOW);
    vi.setSystemTime(NOW + 3 * HOUR);
    services(...Object.keys(ANSWERS));
    const { note } = airAt(await knownAir(SITE, undefined, NOW), SITE, NOW);
    expect(note).toMatch(/^At this hour: 985 hPa.* This is from 2026-12-28 17:00 UTC\.$/);
  } finally {
    vi.useRealTimers();
  }
});

it('believes only numbers that can be', async () => {
  vi.stubGlobal('fetch', () =>
    Promise.resolve(
      Response.json({
        elevation: ['12'],
        results: [
          { name: 'A', latitude: 91, longitude: 0 },
          { name: 5, latitude: 1, longitude: 1 },
          { name: 'B', latitude: 1, longitude: 2, elevation: 9999, country: 'C', admin1: 'B' },
        ],
      }),
    ),
  );
  await expect(heightAt(1, 1)).rejects.toThrow('No height');
  expect(await placesNamed('B')).toEqual([{ name: 'B', region: 'C', latitude: 1, longitude: 2, height: 0 }]);
});

it('reads the remembered place as anyone could have written it', () => {
  const place = { name: 'Home', latitude: 1.5, longitude: 2, height: 3 };
  expect(remembered(JSON.stringify({ place, live: true }))).toEqual({
    place: { ...place, located: false },
    live: true,
    air: undefined,
  });
  for (const text of [null, '', '{', 'null', '5', '{"place":{"name":"x","latitude":"1"}}'])
    expect(remembered(text)).toBeUndefined();
  expect(remembered(JSON.stringify({ place: { ...place, latitude: 100 } }))).toBeUndefined();
});
