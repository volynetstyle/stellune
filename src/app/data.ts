import { readAsset } from '../network.ts';

/** Requests the page started before its scripts loaded (src/site/pages.ts), by path under public/data. */
const prefetched = (globalThis as { stellunePrefetch?: Record<string, Promise<Response>> }).stellunePrefetch ?? {};

/** A file under public/data, or an error that names it. */
export function dataFile(path: string, signal?: AbortSignal, priority = 2): Promise<ArrayBuffer> {
  const early = prefetched[path];
  delete prefetched[path];
  return readAsset('data/' + path, (response) => response.arrayBuffer(), priority, signal, early);
}
/** A file of the sky data (public/data/sky: the star survey, its identities and the atlas catalogues). */
export const skyFile = (path: string, signal?: AbortSignal, priority?: number) =>
  dataFile('sky/' + path, signal, priority);
