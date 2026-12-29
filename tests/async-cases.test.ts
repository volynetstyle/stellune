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

/** The errors that nobody handles while `run` goes on, by their words. */
async function unhandled(run: () => void) {
  const heard: string[] = [],
    hear = (error: Error) => heard.push(error.message),
    others = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', hear);
  try {
    run();
    await settled();
  } finally {
    process.off('unhandledRejection', hear);
    for (const other of others) process.on('unhandledRejection', other);
  }
  return heard;
}

it('S-02: a question that throws stops what it began, and is asked again with the next change', () => {
  const question = signal('good'),
    { all, begin } = works<string>(),
    signals: AbortSignal[] = [];
  const [stop, awaited] = root((stop) => {
    const awaited = latest(
      (signal) => {
        signals.push(signal);
        if (read(question) === 'bad') throw new Error('No such question');
        return begin(signal);
      },
      () => {},
    );
    return [stop, awaited] as const;
  });
  expect(() => set(question, 'bad')).toThrow('No such question');
  expect([awaited(), signals.map((s) => s.aborted)]).toEqual([false, [true, true]]);
  set(question, 'better');
  expect([awaited(), all.length, signals[2]!.aborted]).toEqual([true, 2, false]);
  stop();
  expect(signals[2]!.aborted).toBe(true);
});

it('S-02: loses no error of what is done with an answer', async () => {
  const question = signal(0),
    { all, begin } = works<string>(),
    failed: string[] = [];
  let take: () => void = () => {},
    fail: () => void = () => {};
  const [stop, awaited] = root((stop) => {
    const awaited = latest(
      (signal) => {
        read(question);
        return begin(signal);
      },
      () => take(),
      {
        late: () => {
          throw new Error('late');
        },
        fail: (error) => {
          failed.push(error.message);
          fail();
        },
      },
    );
    return [stop, awaited] as const;
  });
  const throws = (words: string) => () => {
    throw new Error(words);
  };
  take = throws('take');
  expect(await unhandled(() => all[0]!.done(''))).toEqual([]);
  expect([failed.splice(0), awaited()]).toEqual([['take'], false]);

  // It asks the next question first: `fail` is not told of the one before.
  set(question, 1);
  take = () => {
    set(question, 2);
    throw new Error('take, too late');
  };
  expect(await unhandled(() => all[1]!.done(''))).toEqual(['take, too late']);
  expect([failed.splice(0), awaited()]).toEqual([[], true]);

  set(question, 3);
  expect(await unhandled(() => all[2]!.done(''))).toEqual(['late']);
  expect([failed.splice(0), awaited()]).toEqual([[], true]);

  fail = throws('fail');
  expect(await unhandled(() => all[3]!.refuse(new Error('refused')))).toEqual(['fail']);
  expect([failed.splice(0), awaited()]).toEqual([['refused'], false]);
  stop();
});

it('S-02: an answer may lead to the next question', async () => {
  const question = signal(0),
    { all, begin } = works<string>(),
    taken: string[] = [];
  const [stop, awaited] = root((stop) => {
    const awaited = latest(
      (signal) => (read(question) < 2 ? begin(signal) : undefined),
      (value) => {
        taken.push(value);
        set(question, peek(question) + 1);
      },
    );
    return [stop, awaited] as const;
  });
  all[0]!.done('a');
  await settled();
  expect([taken, awaited(), all.length]).toEqual([['a'], true, 2]);
  all[1]!.done('b');
  await settled();
  expect([taken, awaited(), all.length]).toEqual([['a', 'b'], false, 2]);
  stop();
});

it('S-02: whoever hears the abort may change the question, and the last one still stands alone', async () => {
  const question = signal('first'),
    asked: { of: string; signal: AbortSignal; done: (value: string) => void }[] = [],
    taken: string[] = [];
  const stop = root((stop) => {
    latest(
      (signal) => {
        const of = read(question);
        if (of === 'first') signal.addEventListener('abort', () => set(question, 'third'));
        return new Promise<string>((done) => asked.push({ of, signal, done }));
      },
      (value) => taken.push(value),
    );
    return stop;
  });
  set(question, 'second');
  expect(peek(question)).toBe('third');
  expect(asked.filter(({ signal }) => !signal.aborted).map(({ of }) => of)).toEqual(['third']);
  for (const { of, done } of asked) done(of);
  await settled();
  expect(taken).toEqual(['third']);
  stop();
});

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
