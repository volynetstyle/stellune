import { expect, it } from 'vitest';
import { acquire } from '../src/network.ts';

it('admits the highest-priority waiting request when a slot opens and skips cancelled requests', async () => {
  const slots = await Promise.all(Array.from({ length: 6 }, () => acquire(0)));
  const admitted: number[] = [];
  const wait = (priority: number, signal?: AbortSignal) =>
    acquire(priority, signal).then((release) => {
      admitted.push(priority);
      return release;
    });
  const abort = new AbortController();
  const background = wait(20),
    cancelled = wait(1, abort.signal),
    urgent = wait(2);
  await Promise.resolve();
  expect(admitted).toEqual([]);
  abort.abort();
  await expect(cancelled).rejects.toHaveProperty('name', 'AbortError');

  slots.pop()!();
  const releaseUrgent = await urgent;
  expect(admitted).toEqual([2]);
  releaseUrgent();
  const releaseBackground = await background;
  expect(admitted).toEqual([2, 20]);
  releaseBackground();
  for (const release of slots) release();
});
