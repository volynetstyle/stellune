const LIMIT = 6;
type Release = () => void;
interface Waiter {
  priority: number;
  admit: () => void;
}

let active = 0;
const waiting: Waiter[] = [];

function release() {
  active--;
  waiting.shift()?.admit();
}

/** A slot for one response, held until its body has been read. Smaller priority values are admitted first. */
export async function acquire(priority: number, signal?: AbortSignal): Promise<Release> {
  signal?.throwIfAborted();
  if (active < LIMIT) {
    active++;
    return release;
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
        active++;
        resolve(release);
      },
    };
    let index = waiting.length;
    while (index > 0 && waiting[index - 1]!.priority > priority) index--;
    waiting.splice(index, 0, waiter);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

export async function readAsset<T>(
  path: string,
  read: (response: Response) => Promise<T>,
  priority: number,
  signal?: AbortSignal,
  early?: Promise<Response>,
  fresh = false,
): Promise<T> {
  const release = await acquire(priority, signal);
  try {
    signal?.throwIfAborted();
    const response = await (early ??
      fetch(`${import.meta.env.BASE_URL}${path}`, { signal, cache: fresh ? 'reload' : 'default' }));
    if (!response.ok) throw new Error(`${path} unavailable (${response.status})`);
    const result = await read(response);
    signal?.throwIfAborted();
    return result;
  } finally {
    release();
  }
}
