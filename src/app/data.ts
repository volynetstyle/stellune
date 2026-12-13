const base = import.meta.env.BASE_URL;

/** Requests the page started before its scripts loaded (src/site/pages.ts), by path under public/data. */
const prefetched = (globalThis as { stellunePrefetch?: Record<string, Promise<Response>> }).stellunePrefetch ?? {};

/** A file under public/data, or an error that names it. */
export async function dataFile(path: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const early = prefetched[path];
  delete prefetched[path];
  const response = await (early ?? fetch(`${base}data/${path}`, { signal }));
  if (!response.ok) throw new Error(`${path} unavailable`);
  return response.arrayBuffer();
}
/** A file of the sky data (public/data/sky: the star survey, its identities and the atlas catalogues). */
export const skyFile = (path: string, signal?: AbortSignal) => dataFile('sky/' + path, signal);
