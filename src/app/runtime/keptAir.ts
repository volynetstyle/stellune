// The light of the places last seen, on the device: what the tables of a place are made of in one short pass
// (src/render/atmosphere.ts), in place of eight that take a slow graphics processor seconds. Only what the same browser
// and processor have made themselves from the same inputs with the same programs is read again. Whatever is missing,
// damaged or refused is made anew.
import { digest } from '../../asset.ts';
import type { FieldStore } from '../../render/atmosphere.ts';
import { yieldToMain } from '../../render/gpu.ts';
import { shelf } from '../../storage.ts';

/** Three places, 6 MB each. */
const places = shelf('stellune.air', 3);
/** The first frames, and a hand on the sliders of the air, come before this, ms. */
const REST = 3000;
/** The checks of the development server compute their tables, unless they ask for these. */
const wanted = import.meta.env.PROD || new URLSearchParams(location.search).get('air') === 'kept';

/** Numbers read between two frames: a millisecond or less. */
const PART = 1 << 17;
/** Light that is a number everywhere and is somewhere: a lost or failing processor leaves other things in its memory. */
async function sound(bytes: ArrayBuffer) {
  const values = new Float32Array(bytes);
  let light = false;
  for (let from = 0; from < values.length; from += PART) {
    await yieldToMain();
    for (const value of values.subarray(from, from + PART)) {
      if (!Number.isFinite(value)) return false;
      light ||= value > 0;
    }
  }
  return light;
}

/** Whether any place is kept: known before the graphics processor is there. */
export const anyAir = async () => wanted && places.any();

/** The last place, until it is kept. */
let waiting: AbortController | undefined,
  forgotten = false;
/** Drops them all. This page keeps none after that: its sky is still that of the place to be forgotten. */
export function forgetAir() {
  forgotten = true;
  waiting?.abort();
  return places.clear();
}

export function keptAir({ adapterInfo }: Pick<GPUDevice, 'adapterInfo'>): FieldStore | undefined {
  if (!wanted) return undefined;
  const { vendor, architecture, device, description } = (adapterInfo as GPUAdapterInfo | undefined) ?? {};
  const maker = [navigator.userAgent, vendor, architecture, device, description].join('\n');
  const address = async (inputs: Blob) =>
    `${import.meta.env.BASE_URL}air/${await digest(await new Blob([maker, inputs]).arrayBuffer())}`;

  const find = async (inputs: Blob, size: number) => {
    const url = await address(inputs),
      response = await places.find(url);
    if (!response) return;
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength === size && (await digest(bytes)) === response.headers.get('X-Sha256')) return bytes;
    await places.drop(url);
  };
  return {
    // What cannot be read, or not hashed as on a page that is not secure, is made anew.
    find: (inputs, size) => find(inputs, size).catch(() => undefined),
    keep(inputs, read, drop) {
      if (forgotten) return drop();
      waiting?.abort();
      const own = (waiting = new AbortController()),
        { signal } = own;
      const save = async () => {
        const bytes = await read();
        if (!(await sound(bytes))) return;
        const [url, sum] = await Promise.all([address(inputs), digest(bytes)]);
        await places.keep(url, new Response(bytes, { headers: { 'X-Sha256': sum } }), signal);
      };
      const timer = setTimeout(() => {
        // What cannot be read is not kept.
        save()
          .catch(() => {})
          .finally(() => own.abort());
      }, REST);
      // It is kept, or another place came, or all are to be forgotten.
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        drop();
      });
    },
  };
}
