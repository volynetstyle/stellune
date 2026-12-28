import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ask, permit } from '../src/services/ask.ts';
import type { Service } from '../src/services/services.ts';

const HOUR = 3_600_000;
let hosts = 0;
/** A service of its own for each test: one that wants to be left alone does not disturb the next. */
const service = (kept = true): Service<number> => ({
  address: `https://service-${++hosts}.example/v1`,
  fresh: HOUR,
  holds: 24 * HOUR,
  kept,
  read(json) {
    const { value } = Object(json) as { value?: unknown };
    if (typeof value !== 'number') throw new Error('Not a number');
    return value;
  },
});

/** The browser's cache, as far as it is used. */
const device = new Map<string, Response>();
type Reply = (url: string, init: RequestInit) => Response | Promise<Response>;
/** What the network answers, in turn, the last again and again. Returns what was asked. */
function network(...replies: Reply[]) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    init.signal?.throwIfAborted();
    asked.push(url);
    return replies[Math.min(asked.length, replies.length) - 1]!(url, init);
  });
  return asked;
}
const value =
  (value: unknown): Reply =>
  () =>
    Response.json({ value });
const status =
  (status: number, headers?: HeadersInit): Reply =>
  () =>
    new Response('{}', { status, headers });
const cut: Reply = () => {
  throw new TypeError('Failed to fetch');
};
/** Answers when it is told to, and not after it is no longer wanted. */
function slow(answer = 1) {
  let come = () => {};
  const reply: Reply = (_, { signal }) =>
    new Promise((resolve, reject) => {
      come = () => resolve(Response.json({ value: answer }));
      signal!.addEventListener('abort', () => reject(signal!.reason));
    });
  return { reply, come: () => come() };
}
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);
const turn = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async (url: string) => device.get(url)?.clone(),
      put: async (url: string, response: Response) => void device.set(url, response),
      keys: async () => [...device.keys()],
      delete: async (url: string) => device.delete(url),
    }),
    delete: async () => device.clear(),
  });
  permit(true);
});
afterEach(() => {
  permit(false);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('asks nothing without leave, and drops everything when it is taken back', async () => {
  const s = service(),
    asked = network(value(1));
  permit(false);
  await expect(ask(s, { a: 1 })).rejects.toThrow('has not asked');
  expect(asked).toEqual([]);
  permit(true);
  await ask(s, { a: 1 });
  expect(device.size).toBe(1);
  permit(false);
  expect(device.size).toBe(0);

  // What is under way is stopped, and does not come back to the device.
  permit(true);
  const { reply, come } = slow();
  network(reply);
  const waiting = ask(s, { a: 1 });
  await turn();
  permit(false);
  await expect(waiting).rejects.toThrow('forgotten');
  come();
  await turn();
  expect(device.size).toBe(0);
});

it('asks once for all who wait, and stops when the last of them leaves', async () => {
  const { reply, come } = slow(7),
    s = service(),
    asked = network(reply);
  const one = new AbortController(),
    two = new AbortController();
  const first = ask(s, {}, one.signal),
    second = ask(s, {}, two.signal);
  await turn();
  one.abort(new Error('left'));
  await expect(first).rejects.toThrow('left');
  come();
  expect(await second).toMatchObject({ value: 7, old: false });
  expect(asked).toHaveLength(1);

  let stopped = false;
  network((url, init) => {
    init.signal!.addEventListener('abort', () => (stopped = true));
    return slow().reply(url, init);
  });
  const three = new AbortController(),
    third = ask(service(), {}, three.signal);
  await turn();
  three.abort(new Error('left'));
  await expect(third).rejects.toThrow('left');
  expect(stopped).toBe(true);
});

it('asks again only for what is no longer fresh, and does with it while nothing new comes', async () => {
  const s = service(),
    asked = network(value(1), value(2), cut);
  const at = Date.now();
  await ask(s, {});
  later(HOUR - 1);
  expect(await ask(s, {})).toEqual({ value: 1, at, old: false });
  expect(asked).toHaveLength(1);
  later(1);
  expect(await ask(s, {})).toEqual({ value: 2, at: at + HOUR, old: false });
  later(5 * HOUR);
  expect(await ask(s, {})).toEqual({ value: 2, at: at + HOUR, old: true });
  later(20 * HOUR);
  await expect(ask(s, {})).rejects.toThrow('Failed to fetch');
});

it('does with an older answer when the new one takes too long', { timeout: 10_000 }, async () => {
  const s = service();
  network(value(1), slow().reply);
  await ask(s, {});
  later(2 * HOUR);
  expect(await ask(s, {})).toMatchObject({ value: 1, old: true });
});

it('keeps on the device only what may be kept, and believes it no more than the network', async () => {
  network(value(1));
  await ask(service(false), {});
  expect(device.size).toBe(0);

  const s = service(),
    url = `${s.address}?a=1`,
    put = (body: string, age: number) =>
      device.set(url, new Response(body, { headers: { 'X-At': String(Date.now() - age) } }));
  // From another visit.
  put('{"value":5}', 0);
  let asked = network(value(1));
  expect(await ask(s, { a: 1 })).toMatchObject({ value: 5 });
  expect(asked).toEqual([]);
  // Damaged, too old, or from the future.
  for (const [body, age] of [
    ['{"value":"5"}', 0],
    ['{', 0],
    ['{"value":5}', 25 * HOUR],
    ['{"value":5}', -HOUR],
  ] as const) {
    permit(false);
    permit(true);
    put(body, age);
    asked = network(value(1));
    expect(await ask(s, { a: 1 })).toMatchObject({ value: 1 });
    expect(asked).toEqual([url]);
  }
});

it('works where the browser keeps nothing', async () => {
  vi.stubGlobal('caches', { open: () => Promise.reject(new DOMException('No', 'SecurityError')), delete: async () => {} });
  const s = service(),
    asked = network(value(1));
  await ask(s, {});
  expect(await ask(s, {})).toMatchObject({ value: 1 });
  expect(asked).toHaveLength(1);
});

it('tries once more after what may pass, and only then', async () => {
  let asked = network(cut, status(503), value(1));
  await expect(ask(service(), {})).rejects.toThrow('answered 503');
  expect(asked).toHaveLength(2);
  // To be left alone may be asked with the second answer, too.
  const busy = service();
  asked = network(cut, status(429), value(1));
  await expect(ask(busy, {})).rejects.toThrow('answered 429');
  await expect(ask(busy, {})).rejects.toThrow('left alone');
  expect(asked).toHaveLength(2);
  asked = network(status(502), value(1));
  expect(await ask(service(), {})).toMatchObject({ value: 1 });
  for (const reply of [status(400), value('nothing of use')]) {
    asked = network(reply, value(1));
    await expect(ask(service(), {})).rejects.toThrow();
    expect(asked).toHaveLength(1);
  }
});

it('finds an answer again the next day, though the days it asks for are others', async () => {
  const s: Service<number> = { ...service(), days: (now) => ({ end: new Date(now).toISOString().slice(0, 10) }) };
  const asked = network(value(1), cut);
  vi.setSystemTime(Date.UTC(2026, 0, 1, 17));
  await ask(s, { a: 1 });
  later(23 * HOUR);
  expect(await ask(s, { a: 1 })).toMatchObject({ value: 1, old: true });
  expect(asked).toHaveLength(3);
  expect(asked[0]).toMatch(/a=1&end=\d{4}-\d\d-\d\d$/);
  expect(new Set(asked).size).toBe(2);
  expect([...device.keys()]).toEqual([`${s.address}?a=1`]);
});

it('leaves a service alone for as long as it wants', async () => {
  for (const [reply, rest] of [
    [status(429), 600_000],
    [status(429, { 'Retry-After': '30' }), 30_000],
    [status(503, { 'Retry-After': new Date(Date.now() + 60_000).toUTCString() }), 60_000],
  ] as const) {
    const s = service(),
      asked = network(reply, value(1));
    await expect(ask(s, {})).rejects.toThrow('answered');
    later(rest - 2000);
    // Any question to the same host.
    await expect(ask(s, { b: 2 })).rejects.toThrow('left alone');
    expect(asked).toHaveLength(1);
    later(2000);
    expect(await ask(s, { b: 2 })).toMatchObject({ value: 1 });
  }
});

it('reads no more than an answer can be', async () => {
  let read = 0,
    cancelled = false;
  network(
    () =>
      new Response(
        new ReadableStream({
          pull(to) {
            read++;
            to.enqueue(new Uint8Array(64 * 1024));
          },
          cancel() {
            cancelled = true;
          },
        }),
      ),
  );
  await expect(ask(service(), {})).rejects.toThrow('too much');
  await turn();
  expect(cancelled).toBe(true);
  expect(read).toBeLessThan(10);
});

it('lets one tab bring what several want', async () => {
  // Another tab holds the lock, and has the answer by the time it lets go.
  const s = service();
  vi.stubGlobal('navigator', {
    onLine: true,
    locks: {
      request: async (name: string, _: unknown, work: () => Promise<unknown>) => {
        device.set(name.replace('stellune ', ''), new Response('{"value":9}', { headers: { 'X-At': `${Date.now()}` } }));
        return work();
      },
    },
  });
  const asked = network(value(1));
  expect(await ask(s, {})).toMatchObject({ value: 9 });
  expect(asked).toEqual([]);
});

it('does not wait for the network of a device that is not in one', async () => {
  vi.stubGlobal('navigator', { onLine: false });
  const asked = network(value(1));
  await expect(ask(service(), {})).rejects.toThrow('No connection');
  expect(asked).toEqual([]);
});
