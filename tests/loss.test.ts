import { expect, it } from 'vitest';
import { asks, follow, followed, report, type Loss } from '../src/app/runtime/loss.ts';

const minute = 60_000;
const loss = (at: number, more: Partial<Loss> = {}): Loss => ({
  at,
  open: 50_000,
  ready: 40_000,
  reason: 'unknown',
  message: 'hung',
  hidden: false,
  frames: 7,
  width: 1920,
  height: 1200,
  steps: [],
  ...more,
});

it('opens the sky again after a first loss, and asks after a second one that comes soon', () => {
  expect(asks([loss(0, { ready: undefined })])).toBe(false);
  expect(asks([loss(0), loss(minute)])).toBe(false);
  expect(asks([loss(0), loss(minute, { ready: 29_000 })])).toBe(true);
  expect(asks([loss(0), loss(minute, { ready: undefined })])).toBe(true);
});

it('asks at the third loss in ten minutes, but not for a GPU taken from a hidden page', () => {
  expect(asks([loss(0), loss(minute), loss(2 * minute)])).toBe(true);
  expect(asks([loss(0), loss(minute), loss(11 * minute)])).toBe(false);
  expect(asks([loss(0, { hidden: true }), loss(minute), loss(2 * minute)])).toBe(false);
});

it('has work given in portions as one step, which ends with the last of them', async () => {
  let now = 100;
  const clock = () => now,
    ends: (() => void)[] = [];
  const portion = () => follow('order', new Promise<void>((done) => ends.push(done)), clock);
  const first = portion();
  now = 110;
  const second = portion();
  now = 150;
  ends[0]!();
  await first;
  expect(followed(1000).at(-1)).toEqual({ name: 'order', from: 100 });
  now = 160;
  ends[1]!();
  await second;
  expect(followed(1000).at(-1)).toEqual({ name: 'order', from: 100, to: 160 });
});

it('does not take the answers that come with a loss for finished work', async () => {
  let now = 1000;
  const clock = () => now;
  await follow('tables', Promise.resolve(), clock);
  now = 5000;
  await follow('first frame', Promise.resolve(), clock);
  await follow('land', Promise.reject(new Error('lost')), clock).catch(() => {});
  const steps = followed(5050).slice(-3);
  expect(steps).toEqual([
    { name: 'tables', from: 1000, to: 1000 },
    { name: 'first frame', from: 5000 },
    { name: 'land', from: 5000 },
  ]);
  const text = report([loss(0, { steps })], ['GPU: adreno']);
  expect(text).toContain('GPU: adreno');
  expect(text).toContain('reason: unknown: hung');
  expect(text).toContain('tables: 1.0 s to 1.0 s');
  expect(text).toContain('first frame: 5.0 s to ?, not known to have ended');
});
