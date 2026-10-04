import type { ObserverLocation } from "../astronomy/locations.ts";
import { parseWeatherForecast, weatherAt, weatherUrl, compositionUrl, parseComposition,
  type LocalWeatherState, type WeatherForecast } from "./model.ts";

const REFRESH_MS = 30 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const MAX_CACHE_AGE_MS = 6 * 60 * 60 * 1000;
const STORAGE_KEY = "stellune.weather.v1";
interface CacheEntry { forecast: WeatherForecast; payload: unknown; compositionPayload?: unknown }
interface StoredEntry { key: string; fetchedAt: number; payload: unknown; compositionPayload?: unknown }
interface Dependencies {
  fetch?: typeof fetch;
  now?: () => number;
  storage?: Pick<Storage, "getItem" | "setItem">;
  debounceMs?: number;
  composition?: boolean;
}

/** Cancellable, bounded local cache. Network updates never block the first sky frame. */
export function createWeatherClient(onState: (state: LocalWeatherState) => void, dependencies: Dependencies = {}) {
  const request = dependencies.fetch ?? globalThis.fetch.bind(globalThis);
  const now = dependencies.now ?? Date.now;
  let storage = dependencies.storage;
  if (!storage && typeof window !== "undefined") {
    try { storage = window.localStorage; } catch { /* Storage can be denied. */ }
  }
  const cache = new Map<string, CacheEntry>();
  const attempts = new Map<string, number>();
  let current: { location: ObserverLocation; date: Date; enabled: boolean } | null = null;
  let activeKey = "";
  let controller: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  let signature = "";
  const keyOf = (location: ObserverLocation) => `${location.latitude},${location.longitude},${location.elevation}`;

  function emit(state: LocalWeatherState) {
    if (disposed) return;
    const next = `${state.status}:${state.sample?.time}:${state.fetchedAt}:${state.sample?.composition?.aod550}`;
    if (signature === next) return;
    signature = next;
    onState(state);
  }
  function readCache(key: string, location: ObserverLocation): CacheEntry | undefined {
    const memory = cache.get(key);
    if (memory) return memory;
    try {
      const raw = storage?.getItem(STORAGE_KEY);
      if (!raw || raw.length > 1000000) return;
      const entries: unknown = JSON.parse(raw);
      if (!Array.isArray(entries)) return;
      const stored = entries.find((entry: StoredEntry) => entry?.key === key);
      if (!stored || !Number.isFinite(stored.fetchedAt) || stored.fetchedAt > now() ||
          now() - stored.fetchedAt > MAX_CACHE_AGE_MS) return;
      const entry: CacheEntry = { forecast: parseWeatherForecast(stored.payload, location, stored.fetchedAt), payload: stored.payload };
      if (stored.compositionPayload) {
        entry.compositionPayload = stored.compositionPayload;
        entry.forecast.composition = parseComposition(stored.compositionPayload, stored.fetchedAt);
      }
      cache.set(key, entry);
      return entry;
    } catch { return; }
  }
  function saveCache(key: string, entry: CacheEntry) {
    cache.delete(key);
    cache.set(key, entry);
    while (cache.size > 3) cache.delete(cache.keys().next().value!);
    try {
      const entries = [...cache].map(([key, entry]) => ({ key, fetchedAt: entry.forecast.fetchedAt, payload: entry.payload,
        compositionPayload: entry.compositionPayload }));
      storage?.setItem(STORAGE_KEY, JSON.stringify(entries));
    } catch { /* Memory cache still works when storage is unavailable or full. */ }
  }
  function publishCached(entry: CacheEntry | undefined, status: "ready" | "cached" | "loading" | "unavailable") {
    const usable = entry && now() - entry.forecast.fetchedAt <= MAX_CACHE_AGE_MS;
    const sample = usable && current ? weatherAt(entry.forecast, current.date) : null;
    emit({ status: usable && !sample ? "outside-range" : status,
      sample, fetchedAt: usable ? entry.forecast.fetchedAt : null });
  }
  async function load(key: string, location: ObserverLocation) {
    const abort = new AbortController();
    controller = abort;
    attempts.set(key, now());
    while (attempts.size > 10) attempts.delete(attempts.keys().next().value!);
    const timeout = setTimeout(() => abort.abort(), 10000);
    // Independent provider request; its failure never discards meteorology.
    const compositionRequest = dependencies.composition === false ? Promise.resolve(null) :
      request(compositionUrl(location), { signal: abort.signal, credentials: "omit" })
        .then(response => response.ok ? response.json() as Promise<unknown> : null).catch(() => null);
    try {
      const response = await request(weatherUrl(location), { signal: abort.signal, credentials: "omit" });
      if (!response.ok) throw new Error(`Weather HTTP ${response.status}`);
      const payload: unknown = await response.json();
      if (disposed || controller !== abort || activeKey !== key) return;
      const entry: CacheEntry = { forecast: parseWeatherForecast(payload, location, now()), payload };
      saveCache(key, entry);
      publishCached(entry, "ready");
      const compositionPayload = await compositionRequest;
      if (disposed || controller !== abort || activeKey !== key) return;
      if (compositionPayload) {
        entry.compositionPayload = compositionPayload;
        entry.forecast.composition = parseComposition(compositionPayload, now());
        saveCache(key, entry);
        publishCached(entry, "ready");
      }
    } catch {
      if (disposed || controller !== abort || activeKey !== key) return;
      const entry = cache.get(key);
      publishCached(entry, entry && now() - entry.forecast.fetchedAt <= MAX_CACHE_AGE_MS ? "cached" : "unavailable");
    } finally {
      clearTimeout(timeout);
      if (controller === abort) controller = null;
    }
  }
  function cancel() {
    clearTimeout(timer);
    timer = undefined;
    if (controller) attempts.delete(activeKey);
    controller?.abort();
    controller = null;
  }
  function sync(location: ObserverLocation, date: Date, enabled = true, force = false) {
    if (disposed) return;
    const wasEnabled = current?.enabled;
    current = { location, date, enabled };
    const key = keyOf(location);
    if (key !== activeKey || (!enabled && wasEnabled !== false) || force) {
      cancel(); activeKey = key; signature = "";
    }
    if (!enabled) { emit({ status: "disabled", sample: null, fetchedAt: null }); return; }
    if (![location.latitude, location.longitude, location.elevation].every(Number.isFinite) ||
        Math.abs(location.latitude) > 90 || Math.abs(location.longitude) > 180 ||
        location.elevation < -500 || location.elevation > 10000) {
      cancel(); emit({ status: "unavailable", sample: null, fetchedAt: null }); return;
    }
    // Forecast API includes the previous seven days and the next sixteen calendar days.
    const day = Math.floor(date.getTime() / 86400000);
    const today = Math.floor(now() / 86400000);
    if (!Number.isFinite(day) || day < today - 7 || day > today + 15) {
      cancel(); emit({ status: "outside-range", sample: null, fetchedAt: null }); return;
    }
    const entry = readCache(key, location);
    const fresh = entry && now() - entry.forecast.fetchedAt < REFRESH_MS;
    if (fresh && !force) { publishCached(entry, "ready"); return; }
    if (controller || timer) return;
    const attempt = attempts.get(key);
    if (!force && attempt !== undefined && now() - attempt < RETRY_MS) {
      publishCached(entry, entry ? "cached" : "unavailable"); return;
    }
    publishCached(entry, "loading");
    timer = setTimeout(() => { timer = undefined; void load(key, { ...location }); }, dependencies.debounceMs ?? 400);
  }
  const refreshTimer = setInterval(() => {
    if (current) sync(current.location, current.date, current.enabled);
  }, RETRY_MS);
  return {
    sync,
    refresh() { if (current) sync(current.location, current.date, current.enabled, true); },
    dispose() { disposed = true; cancel(); clearInterval(refreshTimer); },
  };
}
