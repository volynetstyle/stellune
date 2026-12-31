// Ranges of ESA's files (src/services/archive.ts) over a network that fails in the ways that networks do.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { acquire } from '../src/network.ts';
import { AT_ONCE, pageShelf, readRange } from '../src/services/archive.ts';
import { fakeCaches } from './helpers.ts';

const FILE = 'https://cdn.gea.esac.esa.int/Gaia/x.parquet';
type Reply = (init: RequestInit) => Response | Promise<Response>;
function network(...replies: Reply[]) {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    init.signal?.throwIfAborted();
    asked.push(new Headers(init.headers).get('Range')!);
    return replies[Math.min(asked.length, replies.length) - 1]!(init);
  });
  return asked;
}
const part =
  (size: number, status = 206): Reply =>
  () =>
    new Response(new Uint8Array(size).fill(7), { status });
const cut: Reply = () => {
  throw new TypeError('Failed to fetch');
};
/** Begins to answer, and then says no more. */
const silent: Reply = ({ signal }) =>
  new Response(
    new ReadableStream({
      start(answer) {
        answer.enqueue(new Uint8Array(3));
        signal!.addEventListener('abort', () => answer.error(signal!.reason));
      },
    }),
    { status: 206 },
  );
/** The answer to a question, with every wait on the way cut short. */
async function soon<T>(answer: Promise<T>): Promise<T> {
  let done = false;
  const settle = () => void (done = true);
  answer.then(settle, settle);
  while (!done) await vi.advanceTimersByTimeAsync(1000);
  return answer;
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('gives the part that was asked for', async () => {
  const asked = network(part(10));
  expect(new Uint8Array(await readRange(FILE, 5, 10))).toEqual(new Uint8Array(10).fill(7));
  expect(asked).toEqual(['bytes=5-14']);
});

it.each([
  ['a connection that broke', cut],
  ['a server that stumbled', part(0, 503)],
  ['an answer cut short', part(4)],
  ['an answer that fell silent', silent],
])('asks again after %s', async (_, failure) => {
  const asked = network(failure, part(10));
  expect((await soon(readRange(FILE, 0, 10))).byteLength).toBe(10);
  expect(asked).toHaveLength(2);
});

it('asks three times, and only once for what another try would not mend', async () => {
  const broken = network(cut);
  await expect(soon(readRange(FILE, 0, 10))).rejects.toThrow('Failed to fetch');
  expect(broken).toHaveLength(3);
  // The whole file, and one that is not there.
  for (const status of [200, 404]) {
    const asked = network(part(10, status));
    await expect(soon(readRange(FILE, 0, 10))).rejects.toThrow(String(status));
    expect(asked).toHaveLength(1);
  }
});

it('takes the time that a slow answer needs', async () => {
  network(
    () =>
      new Response(
        new ReadableStream({
          async start(answer) {
            for (let i = 0; i < 10; i++) {
              await new Promise((resolve) => setTimeout(resolve, 15_000));
              answer.enqueue(new Uint8Array(1));
            }
            answer.close();
          },
        }),
        { status: 206 },
      ),
  );
  expect((await soon(readRange(FILE, 0, 10))).byteLength).toBe(10);
});

it('keeps the pages itself, for a browser that may keep the parts of a file asks for one after another', async () => {
  const caches: unknown[] = [];
  network(({ cache }) => (caches.push(cache), new Response(new Uint8Array(10), { status: 206 })));
  await readRange(FILE, 0, 10);
  expect(caches).toEqual(['no-store']);
  // A private window has nothing to keep them in.
  pageShelf.keep('page', [new Uint8Array([1, 2]).buffer]);
  await vi.advanceTimersByTimeAsync(0);
  expect(await pageShelf.find('page')).toBeUndefined();
  vi.stubGlobal('caches', fakeCaches().caches);
  pageShelf.keep('page', [new Uint8Array([1, 2]).buffer, new Uint8Array([3]).buffer]);
  await vi.advanceTimersByTimeAsync(0);
  expect(new Uint8Array((await pageShelf.find('page'))!)).toEqual(new Uint8Array([1, 2, 3]));
  pageShelf.drop('page');
  await vi.advanceTimersByTimeAsync(0);
  expect(await pageShelf.find('page')).toBeUndefined();
});

it('leaves our own files their slots, and gives its own back', async () => {
  const asked = network(
    ({ signal }) =>
      new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason as Error))),
  );
  const stop = new AbortController(),
    waiting = Array.from({ length: AT_ONCE + 5 }, (_, i) => readRange(FILE, 10 * i, 10, stop.signal));
  await vi.advanceTimersByTimeAsync(0);
  expect(asked).toHaveLength(AT_ONCE);
  (await acquire(0))();
  stop.abort();
  await Promise.allSettled(waiting);
  network(part(10));
  expect((await readRange(FILE, 0, 10)).byteLength).toBe(10);
});

it('asks nobody else, and nobody without a connection', async () => {
  const asked = network(part(10));
  await expect(readRange('https://example.org/x', 0, 10)).rejects.toThrow('elsewhere');
  vi.stubGlobal('navigator', { onLine: false });
  await expect(readRange(FILE, 0, 10)).rejects.toThrow('No connection');
  expect(asked).toEqual([]);
});
