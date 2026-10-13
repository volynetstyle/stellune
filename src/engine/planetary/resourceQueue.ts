/** Bound concurrent downloads/decodes, and remove cancelled work before it starts. */
export function createResourceQueue(limit = 2) {
  if (!Number.isInteger(limit) || limit < 1)
    throw new RangeError('Queue limit must be a positive integer.');
  let active = 0;
  const waiting = new Set<() => void>();
  const pump = () => {
    while (active < limit && waiting.size) {
      const start = waiting.values().next().value!;
      waiting.delete(start);
      start();
    }
  };
  return {
    run<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
      return new Promise((resolve, reject) => {
        const cancel = () => {
          waiting.delete(start);
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
        };
        const start = () => {
          signal.removeEventListener('abort', cancel);
          if (signal.aborted) {
            cancel();
            return;
          }
          active++;
          void Promise.resolve()
            .then(operation)
            .then(resolve, reject)
            .finally(() => {
              active--;
              pump();
            });
        };
        if (signal.aborted) {
          cancel();
          return;
        }
        signal.addEventListener('abort', cancel, { once: true });
        waiting.add(start);
        pump();
      });
    },
  };
}
