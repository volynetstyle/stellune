// The sky data kept on the device, read and written from the page. The service worker (sw.ts) serves it.
import { acquire } from '../network.ts';
import type { Offline, Pack } from './packs.ts';

const base = import.meta.env.BASE_URL;
const address = (path: string) => new URL(base + path, location.href).href;

/** The list of the release this page is served by: the service worker answers from its own copy. */
export async function offline(): Promise<Offline> {
  const response = await fetch(base + 'offline.json');
  if (!response.ok) throw new Error(`offline.json unavailable (${response.status})`);
  return response.json() as Promise<Offline>;
}

const storeOf = ({ stores }: Offline, path: string) => stores.find(([prefix]) => path.startsWith(prefix))?.[1];

/** Those of the files that are not on the device. Paths that no store holds are left out. */
export async function missing(list: Offline, files: Iterable<string>): Promise<string[]> {
  const names = new Set(list.stores.map(([, name]) => name));
  const requests = await Promise.all(
    [...names].map(async (name) => ((await caches.has(name)) ? (await caches.open(name)).keys() : [])),
  );
  const have = new Set(requests.flat().map((request) => request.url));
  return [...files].filter((path) => storeOf(list, path) && !have.has(address(path)));
}

/** Keeps these files. The first that fails ends the download, and what came before it stays. */
export async function save(list: Offline, files: readonly string[], signal: AbortSignal, saved: () => void = () => {}) {
  const stop = new AbortController();
  const either = AbortSignal.any([signal, stop.signal]);
  let next = 0;
  const lane = async () => {
    while (next < files.length) {
      const path = files[next++]!,
        name = storeOf(list, path)!;
      // After everything the sky on screen is waiting for.
      const release = await acquire(100, either);
      try {
        const response = await fetch(address(path), { cache: 'no-cache', signal: either });
        if (response.status !== 200) throw new Error(`${path} unavailable (${response.status})`);
        const body = await response.blob();
        await (
          await caches.open(name)
        ).put(address(path), new Response(body, { headers: { 'Content-Type': body.type } }));
        saved();
      } finally {
        release();
      }
    }
  };
  // Four lanes leave two of the page's six slots to the sky.
  try {
    await Promise.all([lane(), lane(), lane(), lane()]);
  } catch (error) {
    stop.abort();
    throw error;
  }
}

export async function remove(list: Offline, { files }: Pack) {
  const open = new Map(
    await Promise.all(list.stores.map(async ([, name]) => [name, await caches.open(name)] as const)),
  );
  for (let i = 0; i < files.length; i += 100)
    await Promise.all(files.slice(i, i + 100).map((path) => open.get(storeOf(list, path)!)!.delete(address(path))));
}
