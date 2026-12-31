// Bytes of the files of Gaia DR4 that ESA gives on its CDN (src/astro/archive.ts). Unlike the services of ask.ts it is not told
// where the reader is, only which pages of the sky are wanted, so it needs no press of a button. A range of bytes is a simple request:
// the browser sends it at once. Several ranges in one request would need a preflight,
// which the CDN refuses.
import type { PageShelf } from '../astro/archive.ts';
import { Slots } from '../network.ts';
import { shelf } from '../storage.ts';
import { GAIA } from './services.ts';

/** Requests at once: they share a connection, and not the slots of our own files. */
export const AT_ONCE = 18;
const slots = new Slots(AT_ONCE);
/** How long an answer may be silent, ms. A slow one takes the time that it needs. */
const PATIENCE = 20_000;
/** What passes is asked for again so many times, and not at once. */
const TRIES = 3,
  PAUSE = 400;

/** Whether it may be read: not by the checks, nor where the reader has asked the browser to save data. */
export function archiveOpen() {
  const { archive, navigator: own } = globalThis as {
    archive?: boolean;
    navigator?: { connection?: { saveData?: boolean } };
  };
  return archive !== false && !own?.connection?.saveData;
}

/** Opens the connection, which takes 0.3 to 0.4 s on a line where a page takes 0.7 s. */
export const meetArchive = () =>
  document.head.append(
    Object.assign(document.createElement('link'), { rel: 'preconnect', href: GAIA, crossOrigin: '' }),
  );

/** The last pages, 45 MB of them. */
const device = shelf('stellune.gaia', 50);
export const pageShelf: PageShelf = {
  find: async (key) => (await device.find(key))?.arrayBuffer(),
  keep: (key, parts) => void device.keep(key, new Response(new Blob(parts))),
  drop: (key) => void device.drop(key),
};

/** What may be mended by another try. A connection that broke is a TypeError of fetch(). */
class Hiccup extends Error {}

/** `priority`: the smaller, the sooner. */
export async function readRange(
  url: string,
  from: number,
  size: number,
  signal?: AbortSignal,
  priority = 0,
): Promise<ArrayBuffer> {
  if (new URL(url).origin !== GAIA) throw new Error('The archive of Gaia is elsewhere');
  for (let tried = 1; ; tried++) {
    if (globalThis.navigator?.onLine === false) throw new Error('No connection to the archive of Gaia');
    const release = await slots.acquire(priority, signal);
    try {
      return await load(url, from, size, signal);
    } catch (error) {
      signal?.throwIfAborted();
      if (tried === TRIES || !(error instanceof Hiccup || error instanceof TypeError)) throw error;
    } finally {
      release();
    }
    // Not all at the same moment.
    await new Promise((resolve) => setTimeout(resolve, PAUSE * tried * (1 + Math.random())));
    signal?.throwIfAborted();
  }
}

async function load(url: string, from: number, size: number, signal?: AbortSignal) {
  const silent = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => silent.abort(new Hiccup('The archive of Gaia does not answer')), PATIENCE);
  };
  wait();
  try {
    const response = await fetch(url, {
      headers: { Range: `bytes=${from}-${from + size - 1}` },
      signal: signal ? AbortSignal.any([silent.signal, signal]) : silent.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      priority: 'low',
      // Of a file that it may keep, Chrome asks for one part after another, for each has to wait for the entry in its cache. The nine
      // columns of a page took 0.6 s so, and take 0.2 s at once.
      cache: 'no-store',
    });
    // A whole file would be 250 MB.
    if (response.status !== 206) {
      void response.body?.cancel();
      throw new (response.status >= 500 ? Hiccup : Error)(`The archive of Gaia answered ${response.status}`);
    }
    const bytes = new Uint8Array(size),
      reader = response.body!.getReader();
    for (let got = 0; ;) {
      wait();
      const { done, value } = await reader.read();
      if (done ? got !== size : got + value.byteLength > size) {
        void reader.cancel();
        throw new Hiccup('The archive of Gaia gave another part');
      }
      if (done) return bytes.buffer;
      bytes.set(value, got);
      got += value.byteLength;
    }
  } finally {
    clearTimeout(timer);
  }
}
