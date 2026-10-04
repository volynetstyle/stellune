import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { LOCATIONS } from "../src/astronomy/locations.ts";
import { atmosphericRgbTransmission } from "../src/observation/atmosphere.ts";
import { createWeatherClient as createLiveWeatherClient } from "../src/weather/client.ts";
import { weatherUrl, parseWeatherForecast, weatherAt, weatherAtmosphere, zenithOpticalDepth,
  type LocalWeatherState } from "../src/weather/model.ts";
import { weatherPayload } from "./fixtures/weather.ts";

const now = Date.parse("2026-10-04T19:00:00Z");
const createWeatherClient = (callback: Parameters<typeof createLiveWeatherClient>[0], dependencies: Parameters<typeof createLiveWeatherClient>[1]) =>
  createLiveWeatherClient(callback, { ...dependencies, composition: false });
const location = LOCATIONS[0]!;
const response = (payload = weatherPayload(now)) => Promise.resolve(new Response(JSON.stringify(payload)));
const sample = () => parseWeatherForecast(weatherPayload(now), location, now).samples[36]!;
const memoryStorage = () => {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
};
const settled = async (predicate: () => boolean) => {
  for (let i = 0; i < 100 && !predicate(); i++) await wait(5);
  assert.ok(predicate(), "weather request should settle");
};

test("weather requests selected coordinates and elevation in explicit UTC/SI-compatible units", () => {
  const url = new URL(weatherUrl(LOCATIONS[3]!));
  assert.equal(url.hostname, "api.open-meteo.com");
  assert.equal(url.searchParams.get("elevation"), "2390");
  assert.equal(url.searchParams.get("timeformat"), "unixtime");
  assert.equal(url.searchParams.get("wind_speed_unit"), "ms");
  assert.ok(url.searchParams.get("hourly")?.includes("surface_pressure"));
});

test("weather parsing converts pressure and coverage, and preserves optional missing data", () => {
  const payload = weatherPayload(now);
  const forecast = parseWeatherForecast(payload, location, now);
  assert.equal(forecast.samples[0]!.pressurePa, 99000);
  assert.equal(forecast.samples[0]!.humidity, 0.65);
  const optionalMissing = { ...payload, hourly: { ...payload.hourly, visibility: [null], cloud_cover_low: [null] } };
  const missing = parseWeatherForecast(optionalMissing, location, now).samples[0]!;
  assert.equal(missing.visibilityM, null);
  assert.equal(missing.cloudLow, null);
  assert.throws(() => parseWeatherForecast({ ...payload, hourly_units: { ...payload.hourly_units, surface_pressure: "Pa" } }, location, now));
  assert.throws(() => parseWeatherForecast({ hourly_units: payload.hourly_units, hourly: { time: [now / 1000], temperature_2m: [null] } }, location, now));
});

test("weather sampling uses forecast time, excludes gaps and never extrapolates", () => {
  const forecast = parseWeatherForecast(weatherPayload(now), location, now);
  assert.equal(weatherAt(forecast, new Date(now + 15 * 60000))!.time, now);
  assert.equal(weatherAt(forecast, new Date(now + 7 * 86400000)), null);
  const gap = { ...forecast, samples: forecast.samples.filter(value => Math.abs(value.time - now) > 3600000) };
  assert.equal(weatherAt(gap, new Date(now)), null);
  assert.equal(weatherAt(forecast, new Date(NaN)), null);
});

test("weather drives colour-dependent extinction, pressure and horizon attenuation", () => {
  const clear = weatherAtmosphere(sample());
  const haze = weatherAtmosphere({ ...sample(), visibilityM: 5000 });
  const zenith = atmosphericRgbTransmission(90, clear);
  const horizon = atmosphericRgbTransmission(5, clear);
  const hazy = atmosphericRgbTransmission(90, haze);
  assert.ok(zenith[0] > zenith[2]);
  for (let i = 0; i < 3; i++) {
    assert.ok(horizon[i]! < zenith[i]!);
    assert.ok(hazy[i]! < zenith[i]!);
    assert.ok(Math.abs(zenith[i]! - Math.exp(-zenithOpticalDepth(clear)[i]! * 0.9997119918558381)) < 1e-10);
  }
  assert.equal(weatherAtmosphere({ ...sample(), pressurePa: 50662.5 }).pressureRatio, 0.5);
});

test("humidity fallback and unresolved clouds increase optical depth without inventing aerosol observations", () => {
  const dry = weatherAtmosphere({ ...sample(), visibilityM: null, humidity: 0.35 });
  const humid = weatherAtmosphere({ ...sample(), visibilityM: null, humidity: 0.95 });
  assert.ok(humid.aerosolOpticalDepth550 > dry.aerosolOpticalDepth550);
  const cloudy = weatherAtmosphere({ ...sample(), cloudCover: 1, cloudLow: 1 });
  assert.ok(cloudy.greyOpticalDepth > weatherAtmosphere(sample()).greyOpticalDepth + 3.9);
  const fog = weatherAtmosphere({ ...sample(), visibilityM: 0 });
  assert.ok(zenithOpticalDepth(fog).every(Number.isFinite));
});

test("weather client reuses a forecast when time advances and applies the appropriate hourly sample", async t => {
  const states: LocalWeatherState[] = [];
  let requests = 0;
  const client = createWeatherClient(state => states.push(state), {
    fetch: async () => { requests++; return response(); }, now: () => now, debounceMs: 0,
  });
  t.after(() => client.dispose());
  client.sync(location, new Date(now));
  await settled(() => states.at(-1)?.status === "ready");
  for (let seconds = 1; seconds < 100; seconds++) client.sync(location, new Date(now + seconds * 1000));
  client.sync(location, new Date(now + 3600000));
  assert.equal(requests, 1);
  assert.equal(states.at(-1)!.sample!.time, now + 3600000);
});

test("weather client aborts old locations and ignores even late responses", async t => {
  const states: LocalWeatherState[] = [];
  const pending: { resolve: (response: Response) => void; signal: AbortSignal }[] = [];
  const client = createWeatherClient(state => states.push(state), {
    fetch: async (_url, options) => new Promise<Response>(resolve => pending.push({ resolve, signal: options!.signal! })),
    now: () => now, debounceMs: 0,
  });
  t.after(() => client.dispose());
  client.sync(location, new Date(now));
  await settled(() => pending.length === 1);
  client.sync(LOCATIONS[1]!, new Date(now));
  await settled(() => pending.length === 2);
  assert.ok(pending[0]!.signal.aborted);
  pending[1]!.resolve(await response(weatherPayload(now, 2)));
  await settled(() => states.at(-1)?.status === "ready");
  pending[0]!.resolve(await response(weatherPayload(now, 30)));
  await wait(10);
  assert.equal(states.at(-1)!.sample!.temperatureC, 2);
});

test("saved weather survives reconnect failures, expires, and is never reused for another location", async t => {
  const storage = memoryStorage();
  const first = createWeatherClient(() => {}, { storage, fetch: async () => response(), now: () => now, debounceMs: 0 });
  t.after(() => first.dispose());
  first.sync(location, new Date(now));
  await settled(() => storage.getItem("stellune.weather.v1") !== null);
  first.dispose();
  let clock = now + 3600000;
  const states: LocalWeatherState[] = [];
  const client = createWeatherClient(state => states.push(state), {
    storage, fetch: async () => { throw new Error("offline"); }, now: () => clock, debounceMs: 0,
  });
  t.after(() => client.dispose());
  client.sync(location, new Date(now));
  await settled(() => states.at(-1)?.status === "cached");
  assert.equal(states.at(-1)!.sample!.temperatureC, 12);
  clock += 6 * 3600000;
  client.sync(location, new Date(now));
  await settled(() => states.at(-1)?.status === "unavailable");
  assert.equal(states.at(-1)!.sample, null);
  client.sync(LOCATIONS[1]!, new Date(now));
  await settled(() => states.at(-1)?.status === "unavailable");
  assert.equal(states.at(-1)!.sample, null);
});

test("disabled and distant dates avoid requests; failures retry only after backoff or explicit refresh", async t => {
  const states: LocalWeatherState[] = [];
  let requests = 0;
  const client = createWeatherClient(state => states.push(state), {
    fetch: async () => { requests++; return new Response("bad", { status: 503 }); }, now: () => now, debounceMs: 0,
  });
  t.after(() => client.dispose());
  client.sync(location, new Date(now), false);
  assert.equal(states.at(-1)!.status, "disabled");
  client.sync(location, new Date("2000-01-01"));
  assert.equal(states.at(-1)!.status, "outside-range");
  assert.equal(requests, 0);
  client.sync(location, new Date(now));
  await settled(() => states.at(-1)?.status === "unavailable");
  client.sync(location, new Date(now + 1000));
  assert.equal(requests, 1);
  client.refresh();
  await settled(() => requests === 2 && states.at(-1)?.status === "unavailable");
});
