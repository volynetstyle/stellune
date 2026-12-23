// The functions of a module, called here and run in other threads: a Float64 model takes a core for seconds, while the
// page draws the next case or another model is computed. Arguments and results are copied from thread to thread.
//   const model = pool<typeof import('./retina.ts')>(new URL('./retina.ts', import.meta.url));
//   await model.run('mesopic', 1, 2);
import { availableParallelism } from 'node:os';
import { parentPort, Worker, workerData } from 'node:worker_threads';

type Any = (...args: never[]) => unknown;
type Functions<M> = { [K in keyof M as M[K] extends Any ? K : never]: M[K] extends Any ? M[K] : never };

export function pool<M>(module: URL, size = availableParallelism()) {
  const all: Worker[] = [],
    idle: Worker[] = [],
    waiting: ((worker: Worker) => void)[] = [];
  const next = () => {
    if (!waiting.length) return;
    if (!idle.length && all.length < size) {
      const worker = new Worker(new URL(import.meta.url), { workerData: { pool: module.href } });
      all.push(worker);
      idle.push(worker);
    }
    const worker = idle.pop();
    if (worker) waiting.shift()!(worker);
  };
  return {
    run<K extends keyof Functions<M>>(name: K, ...args: Parameters<Functions<M>[K]>) {
      return new Promise<Awaited<ReturnType<Functions<M>[K]>>>((resolve, reject) => {
        waiting.push((worker) => {
          const answered = ({ value, error }: { value: never; error?: Error }) => {
            worker.off('message', answered).off('error', reject);
            idle.push(worker);
            next();
            if (error) reject(error);
            else resolve(value);
          };
          worker.on('message', answered).on('error', reject);
          worker.postMessage({ name, args });
        });
        next();
      });
    },
    async close() {
      await Promise.all(all.map((worker) => worker.terminate()));
    },
  };
}

// The other side.
const { pool: address } = (workerData ?? {}) as { pool?: string };
if (address && parentPort) {
  const port = parentPort,
    functions = import(address) as Promise<Record<string, Any>>;
  port.on('message', ({ name, args }: { name: string; args: never[] }) => {
    void functions
      .then((module) => module[name]!(...args))
      .then(
        (value) => port.postMessage({ value }),
        (error: unknown) => port.postMessage({ error }),
      );
  });
}
