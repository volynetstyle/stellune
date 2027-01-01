import { verified, type Transport } from './asset.ts';

type Release = () => void;
interface Waiter {
  priority: number;
  admit: () => void;
}

/** So many responses at once, from one place. */
export class Slots {
  private active = 0;
  private readonly waiting: Waiter[] = [];

  constructor(private readonly limit: number) {}

  private readonly release = () => {
    this.active--;
    this.waiting.shift()?.admit();
  };

  /** A slot for one response, held until its body has been read. Smaller priority values are admitted first. */
  async acquire(priority: number, signal?: AbortSignal): Promise<Release> {
    signal?.throwIfAborted();
    const { waiting } = this;
    if (this.active < this.limit) {
      this.active++;
      return this.release;
    }
    return new Promise((resolve, reject) => {
      const abort = () => {
        waiting.splice(waiting.indexOf(waiter), 1);
        reject(signal!.reason);
      };
      const waiter = {
        priority,
        admit: () => {
          signal?.removeEventListener('abort', abort);
          this.active++;
          resolve(this.release);
        },
      };
      let index = waiting.length;
      while (index > 0 && waiting[index - 1]!.priority > priority) index--;
      waiting.splice(index, 0, waiter);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
}

const own = new Slots(6);
/** A slot for one of the site's own files. What is read from elsewhere has slots of its own: a server that is slow to answer
 *  would hold up the sky with these. */
export const acquire = own.acquire.bind(own);

/** Requests the page started before its scripts loaded (src/pages/sky.astro), by path. */
const prefetched = (globalThis as { stellunePrefetch?: Record<string, Promise<Response>> }).stellunePrefetch ?? {};

/** Every asset as a file of its own, at its id under the site's base. */
const fetchFile: Transport = async (id, signal, priority = 2, fresh = false) => {
  const early = prefetched[id];
  delete prefetched[id];
  const release = await acquire(priority, signal);
  try {
    signal?.throwIfAborted();
    const response = await (early ??
      fetch(import.meta.env.BASE_URL + id, { signal, cache: fresh ? 'reload' : 'default' }));
    if (!response.ok) throw new Error(`${id} unavailable (${response.status})`);
    const bytes = await response.arrayBuffer();
    signal?.throwIfAborted();
    return bytes;
  } finally {
    release();
  }
};
/** The bytes an asset is said to have, or an error that names it. */
export const readAsset = verified(fetchFile);
