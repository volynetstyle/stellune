import { afterEach, expect, it, vi } from 'vitest';
import { GpuTimer } from '../src/render/timer.ts';

afterEach(() => vi.unstubAllGlobals());

function fakeTimer() {
  vi.stubGlobal('GPUBufferUsage', { QUERY_RESOLVE: 1, COPY_SRC: 2, MAP_READ: 4, COPY_DST: 8 });
  vi.stubGlobal('GPUMapMode', { READ: 1 });
  const pending: { resolve(): void; reject(error: Error): void }[] = [];
  const buffers: BigUint64Array[] = [];
  const device = {
    createQuerySet: () => ({}),
    createBuffer: ({ usage }: { usage: number }) => {
      if (!(usage & GPUBufferUsage.MAP_READ)) return {};
      const data = new BigUint64Array(128);
      buffers.push(data);
      return {
        mapAsync: () => {
          return new Promise<void>((resolve, reject) => pending.push({ resolve, reject }));
        },
        getMappedRange: () => data.buffer,
        unmap() {},
        destroy() {},
      };
    },
  } as unknown as GPUDevice;
  const encoder = { resolveQuerySet() {}, copyBufferToBuffer() {} } as unknown as GPUCommandEncoder;
  const timer = new GpuTimer(device);
  function submit(id: number, labels = ['points', 'display']) {
    const row = timer.beginFrame(id);
    for (const label of labels) timer.pass(label);
    timer.finish(encoder)?.();
    return row;
  }
  return { timer, submit, pending, buffers, encoder };
}

it('pairs timestamps by submission across async completion, including gaps and excluding preparation', async () => {
  const { timer, submit, pending, buffers, encoder } = fakeTimer();
  timer.pass('transmittance');
  timer.finish(encoder)?.();
  const first = submit(1),
    second = submit(2);
  buffers[0]!.set([1n, 35_000_001n]);
  buffers[1]!.set([1n, 1_000_001n, 4_000_001n, 5_000_001n]);
  buffers[2]!.set([7n, 2_000_007n, 2_000_007n, 3_000_007n]);
  const drained = timer.drain();
  pending[2]!.resolve();
  pending[1]!.resolve();
  pending[0]!.resolve();
  await drained;
  expect(first).toMatchObject({ id: 1, status: 'complete', ms: 5, passes: [1, 1] });
  expect(second).toMatchObject({ id: 2, status: 'complete', ms: 3, passes: [2, 1] });
  expect(timer.summary().transmittance).toEqual({ count: 1, median: 35, p95: 35 });
});

it('never turns incomplete, overflowed, reversed or failed samples into frame times', async () => {
  const { submit, timer, buffers, pending } = fakeTimer();
  expect(submit(1, []).status).toBe('incomplete');
  expect(submit(2, ['points']).status).toBe('incomplete');
  expect(submit(3, [...Array(64).fill('scene'), 'display']).status).toBe('overflow');
  const reversed = submit(4),
    failed = submit(5);
  buffers[0]!.set([900n, 100n, 1000n, 1300n]);
  pending[0]!.resolve();
  pending[1]!.reject(new Error('lost device'));
  await timer.drain();
  expect(reversed.status).toBe('invalid');
  expect(failed.status).toBe('read-error');
  expect(timer.summary()).toEqual({});
});

it('bounds in-flight staging and reuses buffers after draining', async () => {
  const { timer, submit, pending, buffers } = fakeTimer();
  const rows = Array.from({ length: 20 }, (_, i) => submit(i));
  expect(rows.at(-1)!.status).toBe('busy');
  expect(rows.at(-1)!.ms).toBeUndefined();
  const n = buffers.length;
  pending.forEach((p) => p.resolve());
  await timer.drain();
  submit(21);
  expect(buffers.length).toBe(n);
  pending.at(-1)!.resolve();
  await timer.drain();
});
