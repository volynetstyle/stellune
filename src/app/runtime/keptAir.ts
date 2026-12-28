// The light of the places last seen, on the device: what the tables of a place are made of in one short pass
// (src/render/atmosphere.ts), in place of eight that take a slow graphics processor seconds. Only what the same browser
// and processor have made themselves from the same inputs with the same programs is read again. Whatever is missing,
// damaged or refused is made anew.
import type { FieldStore } from '../../render/atmosphere.ts';

/** Not among the caches of the service worker, which drops those of its earlier releases (src/pwa/sw.ts). */
const CACHE = 'stellune.air';
/** So many places, 6 MB each. */
const PLACES = 3;
/** The first frames, and a hand on the sliders of the air, come before this, ms. */
const REST = 3000;

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (bytes: BufferSource) => hex(await crypto.subtle.digest('SHA-256', bytes));

/** The checks of the development server compute their tables, unless they ask for these. */
const wanted = import.meta.env.PROD || new URLSearchParams(location.search).get('air') === 'kept';
// It throws where the browser keeps nothing for the page.
const open = async () => {
  if (!wanted) throw new Error('Not kept here');
  return caches.open(CACHE);
};

/** Whether any place is kept: known before the graphics processor is there. */
export const anyAir = () =>
  open()
    .then((cache) => cache.keys())
    .then((all) => all.length > 0)
    .catch(() => false);

export function keptAir(device: GPUDevice): FieldStore {
  let timer = 0,
    forget: (() => void) | undefined;
  const { vendor, architecture, device: name, description } = device.adapterInfo ?? {};
  const maker = [navigator.userAgent, vendor, architecture, name, description].join('\n');
  const address = async (inputs: Blob) =>
    `${import.meta.env.BASE_URL}air/${await sha(await new Blob([maker, inputs]).arrayBuffer())}`;

  const save = async (inputs: Blob, bytes: ArrayBuffer) => {
    const values = new Float32Array(bytes);
    let light = false;
    for (const value of values) {
      if (!Number.isFinite(value)) return;
      light ||= value > 0;
    }
    if (!light) return;
    const [cache, url, sum] = await Promise.all([open(), address(inputs), sha(bytes)]);
    await cache.put(url, new Response(bytes, { headers: { 'X-Sha256': sum } }));
    // The oldest first.
    const all = await cache.keys();
    await Promise.all(all.slice(0, Math.max(0, all.length - PLACES)).map((old) => cache.delete(old)));
  };

  return {
    async find(inputs, size) {
      try {
        const [cache, url] = await Promise.all([open(), address(inputs)]);
        const response = await cache.match(url);
        if (!response) return;
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength === size && (await sha(bytes)) === response.headers.get('X-Sha256')) return bytes;
        await cache.delete(url);
      } catch {
        /* It is made anew. */
      }
    },
    keep(inputs, read, drop) {
      clearTimeout(timer);
      forget?.();
      forget = drop;
      timer = window.setTimeout(() => {
        forget = undefined;
        read()
          .then((bytes) => save(inputs, bytes))
          .catch(() => {})
          .finally(drop);
      }, REST);
    },
  };
}
