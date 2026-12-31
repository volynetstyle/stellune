interface Pending<V> {
  promise: Promise<V>;
  abort: AbortController;
  waiters: number;
}

/** Deduplicates an in-flight read and cancels it when its last consumer leaves. */
export class SharedReads<V> {
  private readonly pending = new Map<string, Pending<V>>();

  /** Whether that is being read. */
  has(key: string) {
    return this.pending.has(key);
  }

  read(key: string, signal: AbortSignal | undefined, load: (signal: AbortSignal) => Promise<V>): Promise<V> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    let entry = this.pending.get(key);
    if (!entry) {
      const abort = new AbortController();
      const promise = load(abort.signal);
      const created = { promise, abort, waiters: 0 };
      const settle = () => {
        if (this.pending.get(key) === created) this.pending.delete(key);
      };
      void promise.then(settle, settle);
      this.pending.set(key, (entry = created));
    }
    entry.waiters++;
    if (!signal) return entry.promise;
    const current = entry;
    return new Promise((resolve, reject) => {
      const leave = () => {
        if (--current.waiters === 0) {
          if (this.pending.get(key) === current) this.pending.delete(key);
          current.abort.abort(signal.reason);
        }
        reject(signal.reason);
      };
      signal.addEventListener('abort', leave, { once: true });
      void current.promise.then(
        (value) => {
          signal.removeEventListener('abort', leave);
          resolve(value);
        },
        (error: unknown) => {
          signal.removeEventListener('abort', leave);
          reject(error);
        },
      );
    });
  }
}
