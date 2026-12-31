import type { DecodeJob } from './decode.worker.ts';

/** A job of decode.worker.ts, in a worker of its own. What is in `given` moves there instead of being copied. */
export async function decode<T>(job: DecodeJob, signal?: AbortSignal, given: Transferable[] = []): Promise<T> {
  signal?.throwIfAborted();
  const worker = new Worker(new URL('./decode.worker.ts', import.meta.url), { type: 'module', name: job.kind });
  let abort: (() => void) | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      abort = () => {
        worker.terminate();
        reject(signal!.reason);
      };
      signal?.addEventListener('abort', abort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<{ result?: T; error?: string }>) =>
        data.error === undefined ? resolve(data.result!) : reject(new Error(data.error));
      worker.onerror = (event) => reject(new Error(event.message || `${job.kind}: decoding failed`));
      worker.postMessage(job, given);
    });
  } finally {
    if (abort) signal?.removeEventListener('abort', abort);
    worker.terminate();
  }
}

/** createImageBitmap in a worker, or here if a worker cannot make one: the same decoder and options, so the same texels. */
export async function bitmapOffThread(image: Blob, options: ImageBitmapOptions, signal?: AbortSignal) {
  const bitmap = await decode<ImageBitmap>({ kind: 'bitmap', image, options }, signal).catch(() => {
    signal?.throwIfAborted();
    return createImageBitmap(image, options);
  });
  if (signal?.aborted) {
    bitmap.close();
    throw signal.reason;
  }
  return bitmap;
}
