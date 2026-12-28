import { expect, it } from 'vitest';
import { compiledLater } from '../src/render/later.ts';

/** A device whose compilation the test finishes by hand. */
function compiler() {
  const log: string[] = [];
  let finish = () => {},
    fail = (_: Error) => {};
  const pipeline = (made: string) => ({ made }) as unknown as GPUComputePipeline;
  const device = {
    createComputePipeline: () => (log.push('at once'), pipeline('at once')),
    createComputePipelineAsync: () => {
      log.push('later');
      return new Promise<GPUComputePipeline>((resolve, reject) => {
        finish = () => resolve(pipeline('later'));
        fail = reject;
      });
    },
  };
  return { log, device, finish: () => finish(), fail: (error: Error) => fail(error) };
}
const descriptor = {} as GPUComputePipelineDescriptor;
const turn = () => new Promise((resolve) => setTimeout(resolve));

it('compiles a later program once its turn comes, and once only', async () => {
  const { log, device, finish } = compiler();
  let come = () => {};
  const later = compiledLater(device, new Promise<void>((resolve) => (come = resolve)), descriptor);
  await turn();
  expect([log, later.ready]).toEqual([[], false]);
  // Someone needs it before its turn.
  const begun = later.begin();
  expect(log).toEqual(['later']);
  come();
  void later.begin();
  await turn();
  finish();
  await Promise.all([begun, later.done]);
  expect(later.ready).toBe(true);
  expect(later.take()).toEqual({ made: 'later' });
  expect(log).toEqual(['later']);
});

it('gives it at once to whoever cannot wait, and the same one ever after', async () => {
  const { log, device, finish } = compiler();
  const later = compiledLater(device, Promise.resolve(), descriptor);
  await turn();
  const taken = later.take();
  expect(taken).toEqual({ made: 'at once' });
  finish();
  await later.done;
  expect(later.take()).toBe(taken);
  expect(log).toEqual(['later', 'at once']);

  // Taken before it has begun: it is not compiled a second time.
  const other = compiler(),
    soon = compiledLater(other.device, Promise.resolve(), descriptor);
  soon.take();
  await soon.done;
  expect(other.log).toEqual(['at once']);
});

it('tells of a failure to all who wait', async () => {
  const { device, fail } = compiler();
  const later = compiledLater(device, Promise.resolve(), descriptor);
  const begun = later.begin();
  fail(new Error('refused'));
  await expect(begun).rejects.toThrow('refused');
  await expect(later.done).rejects.toThrow('refused');
  expect(later.ready).toBe(false);
});
