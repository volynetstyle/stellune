// Bytes of the files of Gaia DR4 that ESA gives on its CDN (src/astro/archive.ts). Unlike the services of ask.ts it is not told
// where the reader is, only which pages of the sky are wanted, so it needs no press of a button. A range of bytes is a simple request:
// the browser sends it at once, and keeps the answer like that of any file.
import { acquire } from '../network.ts';
import { GAIA } from './services.ts';

/** After the files of our own that a view waits for. */
const PRIORITY = 20;
/** What an answer of 150 kB is waited for, ms. */
const PATIENCE = 30_000;

/** Whether it may be read: not by the checks, nor where the reader has asked the browser to save data. */
export function archiveOpen() {
  const { archive, navigator: own } = globalThis as {
    archive?: boolean;
    navigator?: { connection?: { saveData?: boolean } };
  };
  return archive !== false && !own?.connection?.saveData;
}

export async function readRange(url: string, from: number, size: number, signal?: AbortSignal): Promise<ArrayBuffer> {
  if (new URL(url).origin !== GAIA) throw new Error('The archive of Gaia is elsewhere');
  const release = await acquire(PRIORITY, signal);
  try {
    signal?.throwIfAborted();
    const response = await fetch(url, {
      headers: { Range: `bytes=${from}-${from + size - 1}` },
      signal: AbortSignal.any([AbortSignal.timeout(PATIENCE), ...(signal ? [signal] : [])]),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    });
    // A whole file would be 250 MB.
    if (response.status !== 206) {
      void response.body?.cancel();
      throw new Error(`The archive of Gaia answered ${response.status}`);
    }
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== size) throw new Error('The archive of Gaia gave another part');
    return bytes;
  } finally {
    release();
  }
}
