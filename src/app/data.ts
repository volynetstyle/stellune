import { readAsset } from '../network.ts';

/** Requests the page started before its scripts loaded (src/site/pages.ts), by path under public/data. */
const prefetched = (globalThis as { stellunePrefetch?: Record<string, Promise<Response>> }).stellunePrefetch ?? {};

/** A file under public/data, or an error that names it. `fresh`: from the server, in place of a copy on the device. */
export function dataFile(path: string, signal?: AbortSignal, priority = 2, fresh = false): Promise<ArrayBuffer> {
  const early = prefetched[path];
  delete prefetched[path];
  return readAsset('data/' + path, (response) => response.arrayBuffer(), priority, signal, early, fresh);
}
/** A file of the sky data (public/data/sky: the star survey, its identities and the atlas catalogues). */
export const skyFile = (path: string, signal?: AbortSignal, priority?: number, fresh?: boolean) =>
  dataFile('sky/' + path, signal, priority, fresh);
