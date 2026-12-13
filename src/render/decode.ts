import type { DecodeJob } from './decode.worker.ts';

/** A job of decode.worker.ts, in a worker of its own. */
export function decode<T>(job: DecodeJob): Promise<T> {
  const worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module', name: job.kind });
  return new Promise<T>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<{ result?: T; error?: string }>) =>
      data.error === undefined ? resolve(data.result!) : reject(new Error(data.error));
    worker.onerror = (event) => reject(new Error(event.message || `${job.kind}: decoding failed`));
    worker.postMessage(job);
  }).finally(() => worker.terminate());
}

/** createImageBitmap in a worker, or here if a worker cannot make one: the same decoder and options, so the same texels. */
export const bitmapOffThread = (image: Blob, options: ImageBitmapOptions) =>
  decode<ImageBitmap>({ kind: 'bitmap', image, options }).catch(() => createImageBitmap(image, options));
