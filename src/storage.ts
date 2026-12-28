// What the browser keeps for the page. It can refuse, as in a private window: then nothing is kept and nothing fails.
type Area = 'localStorage' | 'sessionStorage';

export function kept(area: Area, key: string): string | null {
  try {
    return window[area].getItem(key);
  } catch {
    return null;
  }
}

/** Null forgets it. */
export function keep(area: Area, key: string, value: string | null) {
  try {
    if (value === null) window[area].removeItem(key);
    else window[area].setItem(key, value);
  } catch {
    /* The page goes on without it. */
  }
}

/** The last `most` answers of a kind, in the browser's cache by their addresses. The service worker drops the caches of its
 *  earlier releases, named `stellune-…` (src/pwa/sw.ts): these are named otherwise. */
export function shelf(name: `stellune.${string}`, most: number) {
  /** Whatever fails here has only not been kept. */
  const attempt = async <T, E>(work: () => Promise<T>, otherwise: E): Promise<T | E> => {
    try {
      return await work();
    } catch {
      return otherwise;
    }
  };
  return {
    any: () => attempt(async () => (await (await caches.open(name)).keys()).length > 0, false),
    find: (url: string) => attempt(async () => (await caches.open(name)).match(url), undefined),
    /** Not if `signal` is aborted meanwhile: what is to be forgotten does not come back. */
    keep: (url: string, answer: Response, signal?: AbortSignal) =>
      attempt(async () => {
        const cache = await caches.open(name);
        if (signal?.aborted) return;
        await cache.put(url, answer);
        // The oldest first.
        const all = await cache.keys();
        await Promise.all(all.slice(0, Math.max(0, all.length - most)).map((old) => cache.delete(old)));
      }, undefined),
    drop: (url: string) => attempt(async () => void (await (await caches.open(name)).delete(url)), undefined),
    clear: () => attempt(async () => void (await caches.delete(name)), undefined),
  };
}
