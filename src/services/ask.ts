// Asking a service (src/services/services.ts) from the reader's browser. An answer comes from the page's memory, else from
// the device, else from the network, and an older one stands in where the network fails.
//
// - Nothing is asked before permit(true), which follows the reader's own press. permit(false) stops what is under way and
//   drops every answer, here and on the device.
// - One request for all who wait for the same: in the page (SharedReads), and between its tabs (a lock of the browser).
// - A failure that may pass is tried once more. A service that asks to be left alone is left alone.
// - The service learns neither the page nor the reader's cookies, and the browser's own cache, which permit(false) could
//   not empty, holds nothing.
import { SharedReads } from '../shared.ts';
import type { Service } from './services.ts';

export interface Answer<T> {
  readonly value: T;
  /** When the service gave it. */
  readonly at: number;
  /** Older than it should be: the service did not answer now. */
  readonly old: boolean;
}

/** Not among the caches of the service worker, which drops those of its earlier releases (src/pwa/sw.ts). */
const CACHE = 'stellune.services';
/** Answers, about ten places. */
const MOST = 40;
/** The longest answer, bytes; the usual ones are under 10 kB. */
const LONGEST = 256 * 1024;
/** What an answer is waited for, ms, with its second try: less if an older one is here. */
const PATIENCE = 10_000,
  PATIENCE_WITH_OLD = 3000;
/** How long a service rests that asks for it without saying how long, and at most. */
const REST = 600_000,
  LONGEST_REST = 24 * 3_600_000;

let permission: AbortController | undefined;
const memory = new Map<string, { value: unknown; at: number }>();
const resting = new Map<string, number>();
const reads = new SharedReads<Answer<unknown>>();

export const permitted = () => permission !== undefined;
export function permit(yes: boolean) {
  if (yes) {
    permission ??= new AbortController();
    return;
  }
  permission?.abort(new Error('The place is forgotten'));
  permission = undefined;
  memory.clear();
  void globalThis.caches?.delete(CACHE).catch(() => {});
}

/** Opens the connections that will be needed: they take longer than the answers do. */
export function meet(...services: readonly Service<unknown>[]) {
  if (!permission) return;
  for (const href of new Set(services.map((s) => new URL(s.address).origin)))
    document.head.append(Object.assign(document.createElement('link'), { rel: 'preconnect', href, crossOrigin: '' }));
}

/** Rejects if no answer comes and none is kept, or with the reason of `signal`. */
export function ask<T>(
  service: Service<T>,
  about: Readonly<Record<string, string | number>>,
  signal?: AbortSignal,
): Promise<Answer<T>> {
  if (!permission) return Promise.reject(new Error('The reader has not asked for it'));
  const url = `${service.address}?${new URLSearchParams(Object.entries(about).map(([k, v]) => [k, String(v)]))}`;
  const either = signal ? AbortSignal.any([signal, permission.signal]) : permission.signal;
  return reads.read(url, either, (all) => answer(service, url, all)) as Promise<Answer<T>>;
}

async function answer<T>(service: Service<T>, url: string, signal: AbortSignal): Promise<Answer<T>> {
  const here = await recall(service, url);
  signal.throwIfAborted();
  if (here && !here.old) return here;
  try {
    const patience = AbortSignal.any([signal, AbortSignal.timeout(here ? PATIENCE_WITH_OLD : PATIENCE)]);
    if (!service.kept || !globalThis.navigator?.locks) return await bring(service, url, patience);
    return await navigator.locks.request(`stellune ${url}`, { signal: patience }, async () => {
      // Another tab may have brought it while this one waited.
      const brought = await recall(service, url);
      return brought && !brought.old ? brought : bring(service, url, patience);
    });
  } catch (error) {
    signal.throwIfAborted();
    if (here) return here;
    throw error;
  }
}

// ---------------------------------------------------------------- what is here
async function recall<T>(service: Service<T>, url: string): Promise<Answer<T> | undefined> {
  const judge = (known: { value: unknown; at: number } | undefined): Answer<T> | undefined => {
    if (!known) return;
    const age = Date.now() - known.at;
    // An answer from the future is one from a clock that was wrong.
    if (age < 0 || age >= service.holds) return;
    return { value: known.value as T, at: known.at, old: age >= service.fresh };
  };
  const remembered = judge(memory.get(url));
  if (!service.kept || (remembered && !remembered.old)) return remembered;
  try {
    const response = await (await caches.open(CACHE)).match(url);
    if (!response) return remembered;
    const known = { value: service.read(await response.json()), at: Number(response.headers.get('X-At')) };
    return judge(known) ?? remembered;
  } catch {
    // Nothing is kept here, as in a private window, or not what it should be.
    return remembered;
  }
}

async function keep(url: string, text: string, at: number, signal: AbortSignal) {
  try {
    const cache = await caches.open(CACHE);
    // Forgotten meanwhile: it would come back.
    if (signal.aborted) return;
    await cache.put(url, new Response(text, { headers: { 'X-At': String(at) } }));
    const all = await cache.keys();
    await Promise.all(all.slice(0, Math.max(0, all.length - MOST)).map((oldest) => cache.delete(oldest)));
  } catch {
    /* It is asked for again at the next visit. */
  }
}

// ---------------------------------------------------------------- the network
class Refusal extends Error {
  constructor(
    host: string,
    readonly status: number,
    /** Until when the service wants to be left alone. */
    readonly until?: number,
  ) {
    super(`${host} answered ${status}`);
  }
}
/** What a second try may find mended. */
const passing = (error: unknown) =>
  error instanceof Refusal ? error.until === undefined && error.status >= 500 : error instanceof TypeError;

async function bring<T>(service: Service<T>, url: string, signal: AbortSignal): Promise<Answer<T>> {
  const { host } = new URL(url);
  if (globalThis.navigator?.onLine === false) throw new Error('No connection');
  if (Date.now() < (resting.get(host) ?? 0)) throw new Error(`${host} wants to be left alone`);
  let text: string;
  try {
    text = await load(host, url, signal);
  } catch (error) {
    if (error instanceof Refusal && error.until !== undefined) resting.set(host, error.until);
    if (signal.aborted || !passing(error)) throw error;
    // Not all at the same moment.
    await new Promise((resolve) => setTimeout(resolve, 300 + 500 * Math.random()));
    signal.throwIfAborted();
    text = await load(host, url, signal);
  }
  signal.throwIfAborted();
  const value = service.read(JSON.parse(text)),
    at = Date.now();
  memory.delete(url);
  memory.set(url, { value, at });
  if (memory.size > MOST) memory.delete(memory.keys().next().value!);
  if (service.kept) await keep(url, text, at, signal);
  return { value, at, old: false };
}

async function load(host: string, url: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(url, {
    signal,
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    redirect: 'error',
    priority: 'low',
  });
  if (!response.ok) {
    void response.body?.cancel();
    throw new Refusal(host, response.status, rest(response));
  }
  const reader = response.body!.getReader(),
    decoder = new TextDecoder();
  let text = '',
    size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > LONGEST) {
      void reader.cancel();
      throw new Error(`${host} answers too much`);
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Until when it wants to be left alone: Retry-After, in seconds or as a date, if the page may see it. */
function rest({ status, headers }: Response): number | undefined {
  const said = headers.get('Retry-After'),
    now = Date.now();
  if (said === null) return status === 429 ? now + REST : undefined;
  const until = /^\d+$/.test(said) ? now + Number(said) * 1000 : Date.parse(said);
  return Number.isFinite(until) ? Math.min(until, now + LONGEST_REST) : now + REST;
}
