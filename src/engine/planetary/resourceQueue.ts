/** Bound concurrent downloads/decodes, and remove cancelled work before it starts. */
export function createResourceQueue(limit = 2) {
  if (!Number.isInteger(limit) || limit < 1)
    throw new RangeError('Queue limit must be a positive integer.');
  let active = 0;
  const waiting: (() => void)[] = [];
  const pump = () => {
    // TODO: Replace with ring queue to prevent array memory shift
    while (active < limit && waiting.length) waiting.shift()!();
  };
  return {
    run<T>(operation: () => Promise<T>, signal: AbortSignal): Promise<T> {
      return new Promise((resolve, reject) => {
        const cancel = () => {
          const index = waiting.indexOf(start);
          if (index >= 0) waiting.splice(index, 1);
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
        waiting.push(start);
        pump();
      });
    },
  };
}
