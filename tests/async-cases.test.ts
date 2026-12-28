// The witnesses of spec/rxcore-cases.md, S-02 to S-06: what asynchronous work the app needs, done with `latest`, signals
// and plain functions. While these pass, src/jsx/rxcore.ts needs nothing more.
import { peek, read, set, signal } from 'reflex-quant';
import { expect, it } from 'vitest';
import { latest, root } from '../src/jsx/rxcore.ts';

const settled = () => new Promise((resolve) => setTimeout(resolve));
/** Work that the test finishes by hand. */
function works<T>() {
  const all: { signal: AbortSignal; done: (value: T) => void; refuse: (error: Error) => void }[] = [];
  const begin = (signal: AbortSignal) =>
    new Promise<T>((done, refuse) => {
      all.push({ signal, done, refuse });
    });
  return { all, begin };
}

it('S-03: shows a kept answer until the fresh one comes, and never one of another question', async () => {
  const place = signal('Quito'),
    shown = signal('');
  const kept: Record<string, string> = { Quito: 'Quito, yesterday', Kyiv: 'Kyiv, yesterday' };
  const { all, begin } = works<string>();
  const stop = root((stop) => {
    latest(
      (signal) => {
        // What is here is taken in the question itself, so it cannot come late.
        set(shown, kept[read(place)] ?? '');
        return begin(signal);
      },
      (fresh) => set(shown, fresh),
      { fail: () => {} },
    );
    return stop;
  });
  expect(peek(shown)).toBe('Quito, yesterday');
  set(place, 'Kyiv');
  all[0]!.done('Quito, now');
  await settled();
  expect(peek(shown)).toBe('Kyiv, yesterday');
  all[1]!.refuse(new Error('No network'));
  await settled();
  expect(peek(shown)).toBe('Kyiv, yesterday');
  set(place, 'Quito');
  all[2]!.done('Quito, now');
  await settled();
  expect(peek(shown)).toBe('Quito, now');
  stop();
});

it('S-04: shows a wish at once, takes it back if it is refused, and never takes back a later one', async () => {
  const wish = signal(0);
  let granted = 0;
  const { all, begin } = works<number>();
  const stop = root((stop) => {
    latest(
      (signal) => (read(wish) === granted ? undefined : begin(signal)),
      (value) => (granted = value),
      { fail: () => set(wish, granted) },
    );
    return stop;
  });
  set(wish, 1);
  expect(peek(wish)).toBe(1);
  // The refusal of the first comes after the second wish.
  set(wish, 2);
  expect(all[0]!.signal.aborted).toBe(true);
  all[0]!.refuse(new Error('1 cannot be'));
  await settled();
  expect(peek(wish)).toBe(2);
  all[1]!.done(2);
  await settled();
  expect([peek(wish), granted]).toEqual([2, 2]);
  set(wish, 3);
  all[2]!.refuse(new Error('3 cannot be'));
  await settled();
  expect([peek(wish), granted, all.length]).toEqual([2, 2, 3]);
  stop();
});

it('S-04: lets go of every resource but the one of the last wish, however fast they follow', async () => {
  const on = signal(false),
    held = new Set<number>();
  let lock: number | undefined;
  const { all, begin } = works<number>();
  const stop = root((stop) => {
    latest(
      (signal) => {
        if (lock !== undefined) held.delete(lock);
        lock = undefined;
        return read(on) ? begin(signal) : undefined;
      },
      (got) => (lock = got),
      { late: (got) => held.delete(got) },
    );
    return stop;
  });
  const give = (i: number) => {
    held.add(i);
    all[i]!.done(i);
  };
  // On, off and on again before the browser has answered.
  set(on, true);
  set(on, false);
  set(on, true);
  give(0);
  give(1);
  await settled();
  expect([...held]).toEqual([1]);
  set(on, false);
  expect(held.size).toBe(0);
  stop();
});

it('S-06: asks again for a question that has not changed when something it reads says so', async () => {
  const again = signal(0),
    { all, begin } = works<string>(),
    taken: string[] = [];
  const stop = root((stop) => {
    latest(
      (signal) => {
        read(again);
        return begin(signal);
      },
      (value) => taken.push(value),
      { fail: () => taken.push('failed') },
    );
    return stop;
  });
  all[0]!.refuse(new Error('No network'));
  await settled();
  set(again, 1);
  all[1]!.done('there');
  await settled();
  expect(taken).toEqual(['failed', 'there']);
  stop();
});
