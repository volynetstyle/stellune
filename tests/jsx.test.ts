// The reactive core under the JSX runtime (src/jsx/rxcore.ts): ownership, which Quant leaves to its host.
import { batch, read, set, signal } from 'reflex-quant';
import { expect, it } from 'vitest';
import { createComponent, effect, latest, memo, mergeProps, onCleanup, root } from '../src/jsx/rxcore.ts';

it('undoes what a run made before the next run and at the end', () => {
  const outer = signal(0),
    inner = signal(0),
    log: string[] = [];
  const dispose = root((dispose) => {
    effect(() => {
      const o = read(outer);
      effect(() => {
        log.push(`${o}.${read(inner)}`);
        onCleanup(() => log.push(`undo ${o}`));
      });
    });
    return dispose;
  });
  set(inner, 1);
  set(outer, 1);
  // One inner effect is left, not one for each run of the outer.
  set(inner, 2);
  expect(log).toEqual(['0.0', 'undo 0', '0.1', 'undo 0', '1.1', 'undo 1', '1.2']);
  dispose();
  expect(log.pop()).toBe('undo 1');
  set(inner, 3);
  set(outer, 2);
  expect(log.at(-1)).toBe('1.2');
});

it('finishes the first run of an effect inside another before going on', () => {
  const a = signal(0),
    log: string[] = [];
  root(() =>
    effect(() => {
      const n = read(a);
      effect(() => {
        effect(() => void log.push('innermost ' + n));
        log.push('inner ' + n);
      });
      log.push('outer ' + n);
    }),
  );
  set(a, 1);
  expect(log).toEqual(['innermost 0', 'inner 0', 'outer 0', 'innermost 1', 'inner 1', 'outer 1']);
});

it('hands an effect what it last returned', () => {
  const a = signal(1),
    seen: number[] = [];
  root(() =>
    effect<number>((prev) => {
      seen.push(prev);
      return prev + read(a);
    }, 10),
  );
  set(a, 5);
  expect(seen).toEqual([10, 11]);
});

it('keeps the reads of a component out of the effect that creates it', () => {
  const a = signal(1);
  let made = 0;
  root(() =>
    effect(() => {
      createComponent(() => {
        made++;
        return read(a);
      }, {});
    }),
  );
  set(a, 2);
  expect(made).toBe(1);
});

it('stops at an equal memo, and keeps merged props live', () => {
  const a = signal(1);
  let runs = 0;
  root(() => {
    const even = memo(() => read(a) % 2 === 0);
    effect(() => {
      even();
      runs++;
    });
  });
  set(a, 3);
  expect(runs).toBe(1);
  set(a, 4);
  expect(runs).toBe(2);
  const props = mergeProps(
    { x: 0, y: 1 },
    {
      get x() {
        return read(a);
      },
    },
  ) as { x: number; y: number };
  set(a, 7);
  expect([props.x, props.y]).toEqual([7, 1]);
});

it('leaves nothing behind a run that throws, and runs again at the next change', () => {
  const a = signal(0),
    inner = signal(0),
    log: string[] = [];
  const dispose = root((dispose) => {
    effect(() => {
      const n = read(a);
      effect(() => void log.push(`${n}.${read(inner)}`));
      onCleanup(() => log.push('undo ' + n));
      if (n === 1) throw new Error('failed');
    });
    return dispose;
  });
  expect(() => set(a, 1)).toThrow('failed');
  set(inner, 1);
  set(a, 2);
  expect(log).toEqual(['0.0', 'undo 0', '1.0', 'undo 1', '2.1']);
  dispose();
});

it('passes on an error of a nested first run, which then never runs again', () => {
  const a = signal(0),
    log: unknown[] = [];
  root(() =>
    effect(() => {
      try {
        effect(() => {
          log.push(read(a));
          throw new Error('nested');
        });
      } catch (error) {
        log.push((error as Error).message);
      }
    }),
  );
  set(a, 1);
  expect(log).toEqual([0, 'nested']);
});

it('runs every cleanup although one throws, and tracks none of their reads', () => {
  const a = signal(0),
    other = signal(0),
    log: string[] = [];
  let runs = 0;
  root(() =>
    effect(() => {
      runs++;
      if (read(a) > 0) return;
      onCleanup(() => log.push('first made ' + read(other)));
      onCleanup(() => {
        throw new Error('cleanup');
      });
    }),
  );
  expect(() => set(a, 1)).toThrow('cleanup');
  expect(log).toEqual(['first made 0']);
  set(a, 2);
  const before = runs;
  set(other, 1);
  expect(runs).toBe(before);
});

it('sees a change made between a nested first run and the end of the outer one', () => {
  const a = signal(0),
    log: number[] = [];
  root(() =>
    effect(() => {
      effect(() => void log.push(read(a)));
      set(a, 1);
    }),
  );
  set(a, 2);
  expect(log).toEqual([0, 1, 2]);
});

it('rejects UI effect construction inside batch without leaving a watcher', () => {
  const a = signal(0);
  let runs = 0;
  expect(() =>
    root(() =>
      batch(() =>
        effect(() => {
          runs++;
          read(a);
        }),
      ),
    ),
  ).toThrow('UI cannot be created inside batch()');
  expect(runs).toBe(0);
  set(a, 1);
  expect(runs).toBe(0);
});

it('takes the answer to the last question alone', async () => {
  type Asked = { signal: AbortSignal; answer: (value: string) => void; refuse: (error: Error) => void };
  const question = signal<string | undefined>('first'),
    asked = new Map<string, Asked>(),
    log: string[] = [];
  const settled = () => new Promise((resolve) => setTimeout(resolve));
  const [dispose, awaited] = root((dispose) => {
    const awaited = latest(
      (signal) => {
        const q = read(question);
        if (q === undefined) return;
        return new Promise<string>((answer, refuse) => asked.set(q, { signal, answer, refuse }));
      },
      (value) => log.push('take ' + value),
      { late: (value) => log.push('late ' + value), fail: (error) => log.push('fail ' + error.message) },
    );
    return [dispose, awaited] as const;
  });
  const { answer, signal: first } = asked.get('first')!;
  expect([awaited(), first.aborted]).toEqual([true, false]);
  set(question, 'second');
  expect([awaited(), first.aborted]).toEqual([true, true]);
  asked.get('second')!.answer('b');
  await settled();
  expect(awaited()).toBe(false);
  // Late, and of a question that is no longer asked.
  answer('a');
  await settled();
  expect(log.splice(0)).toEqual(['take b', 'late a']);

  set(question, 'third');
  asked.get('third')!.refuse(new Error('c'));
  await settled();
  expect([awaited(), log.splice(0)]).toEqual([false, ['fail c']]);

  set(question, 'fourth');
  set(question, undefined);
  expect(awaited()).toBe(false);
  asked.get('fourth')!.refuse(new Error('nobody waits for it'));
  set(question, 'fifth');
  dispose();
  expect(asked.get('fifth')!.signal.aborted).toBe(true);
  await settled();
  expect(log).toEqual([]);
});
