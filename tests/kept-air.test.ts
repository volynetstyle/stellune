import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { shelf } from '../src/storage.ts';
import { fakeCaches } from './helpers.ts';

const { entries, caches } = fakeCaches();
const bytes = (...values: number[]) => Float32Array.from(values).buffer;
const values = (kept: ArrayBuffer | undefined) => kept && [...new Float32Array(kept)];
const LIGHT = bytes(0, 1.5, 2),
  INPUTS = new Blob(['a place']);
const GPU = { vendor: 'maker', architecture: 'kind', device: '', description: '' } as GPUAdapterInfo;

/** The module as a page has it that was opened with this query. Without a `gpu` the browser does not name it. */
async function page(search = '?air=kept', gpu: GPUAdapterInfo | null = GPU) {
  vi.resetModules();
  vi.stubGlobal('location', { search });
  const { anyAir, forgetAir, keptAir } = await import('../src/app/runtime/keptAir.ts');
  return { anyAir, forgetAir, store: keptAir({ adapterInfo: (gpu ?? undefined) as GPUAdapterInfo }) };
}
type Store = NonNullable<Awaited<ReturnType<typeof page>>['store']>;
/** Hands a sum to the store, and says what became of it. */
function hand(store: Store, sum: ArrayBuffer | Error, inputs = INPUTS) {
  const seen = { read: 0, dropped: 0 };
  store.keep(
    inputs,
    async () => {
      seen.read++;
      if (sum instanceof Error) throw sum;
      return sum;
    },
    () => seen.dropped++,
  );
  return seen;
}
/** Past the rest that the first frames have, and all that follows it. */
async function rested() {
  await vi.advanceTimersByTimeAsync(3000);
  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 30));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
}

beforeEach(() => {
  entries.clear();
  vi.stubGlobal('caches', caches);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps the light of a place after a rest, and finds it at the next visit', async () => {
  const { store, anyAir } = await page();
  expect(await anyAir()).toBe(false);
  const seen = hand(store!, LIGHT);
  await vi.advanceTimersByTimeAsync(2900);
  expect(seen).toEqual({ read: 0, dropped: 0 });
  await rested();
  expect(seen).toEqual({ read: 1, dropped: 1 });

  const again = await page();
  expect(await again.anyAir()).toBe(true);
  expect(values(await again.store!.find(INPUTS, LIGHT.byteLength))).toEqual([0, 1.5, 2]);
  expect(await again.store!.find(new Blob(['another place']), LIGHT.byteLength)).toBeUndefined();
  // Made by another processor.
  const other = await page('?air=kept', { ...GPU, architecture: 'other' } as GPUAdapterInfo);
  expect(await other.store!.find(INPUTS, LIGHT.byteLength)).toBeUndefined();
  // One that does not name itself has its own.
  const nameless = await page('?air=kept', null);
  expect(await nameless.store!.find(INPUTS, LIGHT.byteLength)).toBeUndefined();
});

it('drops what is damaged or of another size', async () => {
  const { store } = await page();
  for (const spoil of [
    (kept: Response) => new Response(bytes(0, 1.5, 3), { headers: kept.headers }),
    (kept: Response) => new Response(kept.body),
  ]) {
    hand(store!, LIGHT);
    await rested();
    const [[url, kept]] = [...entries] as [[string, Response]];
    entries.set(url, spoil(kept));
    expect(await store!.find(INPUTS, LIGHT.byteLength)).toBeUndefined();
    expect(entries.size).toBe(0);
  }
  hand(store!, LIGHT);
  await rested();
  expect(await store!.find(INPUTS, LIGHT.byteLength + 4)).toBeUndefined();
  expect(entries.size).toBe(0);
});

it('keeps nothing that is not light, and lets go of it all the same', async () => {
  const { store } = await page();
  for (const sum of [bytes(0, NaN, 1), bytes(0, Infinity), bytes(0, 0), new Error('The device is lost')]) {
    const seen = hand(store!, sum);
    await rested();
    expect(seen).toEqual({ read: 1, dropped: 1 });
  }
  expect(entries.size).toBe(0);
});

it('keeps the last of the places passed through, and three at most', async () => {
  const { store } = await page();
  const passed = hand(store!, LIGHT, new Blob(['on the way']));
  hand(store!, LIGHT, new Blob(['1']));
  expect(passed).toEqual({ read: 0, dropped: 1 });
  await rested();
  expect(passed.read).toBe(0);
  for (const name of ['2', '3', '4']) {
    hand(store!, LIGHT, new Blob([name]));
    await rested();
  }
  expect(entries.size).toBe(3);
  expect(await store!.find(new Blob(['1']), LIGHT.byteLength)).toBeUndefined();
  expect(values(await store!.find(new Blob(['4']), LIGHT.byteLength))).toEqual([0, 1.5, 2]);
});

it('forgets what is kept and what is about to be', async () => {
  const { store, forgetAir } = await page();
  hand(store!, LIGHT);
  await rested();
  const waiting = hand(store!, LIGHT, new Blob(['another place']));
  await forgetAir();
  expect(waiting).toEqual({ read: 0, dropped: 1 });
  expect(entries.size).toBe(0);
  // The sky of the place in other air, which the same page goes on to show.
  expect(hand(store!, LIGHT)).toEqual({ read: 0, dropped: 1 });
  // Forgotten while it is read from the processor.
  const other = await page();
  let come = (_: ArrayBuffer) => {};
  other.store!.keep(
    INPUTS,
    () => new Promise((resolve) => (come = resolve)),
    () => {},
  );
  await rested();
  await other.forgetAir();
  come(LIGHT);
  await rested();
  expect(entries.size).toBe(0);
});

it('is not there for the checks, and does no harm where the browser keeps nothing', async () => {
  const dev = await page('');
  expect(dev.store).toBeUndefined();
  expect(await dev.anyAir()).toBe(false);

  vi.stubGlobal('caches', {
    open: () => Promise.reject(new DOMException('No', 'SecurityError')),
    delete: () => Promise.reject(new DOMException('No', 'SecurityError')),
  });
  const { store, anyAir, forgetAir } = await page();
  expect(await anyAir()).toBe(false);
  expect(await store!.find(INPUTS, 1)).toBeUndefined();
  const seen = hand(store!, LIGHT);
  await rested();
  expect(seen.dropped).toBe(1);
  await forgetAir();

  // A page that is not secure has neither the cache nor hashes.
  vi.stubGlobal('caches', undefined);
  vi.stubGlobal('crypto', {});
  expect(await anyAir()).toBe(false);
  expect(await store!.find(INPUTS, 1)).toBeUndefined();
});

it('shelf: keeps the newest, and nothing that is no longer wanted', async () => {
  const kept = shelf('stellune.test', 2),
    text = async (url: string) => (await kept.find(url))?.text();
  for (const url of ['/a', '/b', '/a', '/c']) await kept.keep(url, new Response(url));
  expect([await text('/a'), await text('/b'), await text('/c')]).toEqual(['/a', undefined, '/c']);
  await kept.keep('/d', new Response('d'), AbortSignal.abort());
  await kept.drop('/c');
  expect([...entries.keys()]).toEqual(['/a']);
  await kept.clear();
  expect(await kept.any()).toBe(false);
});
