import { batch, effect as react, dispose, read, set, signal } from 'reflex-quant';
import { expect, it } from 'vitest';
import { effect, getOwner, memo, onCleanup, root } from '../src/jsx/rxcore.ts';

it('rolls back a completed body when another watcher fails in the same drain', () => {
  const trigger = signal(0),
    source = signal(0),
    log: unknown[] = [];
  const error = new Error('sibling');
  const sibling = react(() => {
    if (read(trigger)) throw error;
  });
  try {
    root(() => {
      const outer = getOwner();
      try {
        effect(() => {
          onCleanup(() => log.push('parent'));
          const m = memo(() => {
            onCleanup(() => log.push('memo'));
            return read(source);
          });
          effect(() => {
            log.push(m());
            onCleanup(() => {
              log.push('child');
              throw new Error('cleanup');
            });
          });
          set(trigger, 1);
        });
      } catch (e) {
        log.push(e);
      }
      expect(getOwner()).toBe(outer);
    });
    set(source, 1);
    expect(log).toEqual([0, 'child', 'memo', 'parent', error]);
    expect(log.at(-1)).toBe(error);
    expect(getOwner()).toBeUndefined();
  } finally {
    dispose(sibling);
  }
});

it('rolls back only the last set of children after a self-write and a sibling failure', () => {
  const trigger = signal(0),
    source = signal(0),
    log: string[] = [];
  const sibling = react(() => {
    if (read(trigger)) throw new Error('sibling');
  });
  try {
    expect(() =>
      effect(() => {
        const n = read(trigger);
        effect(() => {
          log.push(n + '/' + read(source));
          onCleanup(() => log.push('-' + n));
        });
        if (!n) set(trigger, 1);
      }),
    ).toThrow('sibling');
    set(source, 1);
    expect(log).toEqual(['0/0', '-0', '1/0', '-1']);
  } finally {
    dispose(sibling);
  }
});

it('rejects a deferred first run inside a drain even if the caller catches it', () => {
  const x = signal(0);
  let count = 0;
  const stop = root((d) => {
    effect(() => {
      batch(() =>
        batch(() => {
          expect(() =>
            effect(() => {
              count++;
              read(x);
            }),
          ).toThrow('UI cannot be created inside batch()');
        }),
      );
    });
    return d;
  });
  set(x, 1);
  expect(count).toBe(0);
  stop();
});

it('untracks the entire cleanup block and restores tracking afterwards', () => {
  const a = signal(0),
    b = signal(0),
    c = signal(0);
  const log: unknown[] = [];
  const stop = root((d) => {
    effect(() => {
      log.push([read(a), read(c)]);
      for (let i = 0; i < 4; ++i)
        onCleanup(function (this: unknown, ...args: unknown[]) {
          log.push([i, read(b), this, args.length, args[0]]);
        });
    });
    return d;
  });
  set(a, 1);
  set(b, 1);
  set(c, 1);
  stop();
  const cleanup = (v: number) => [3, 2, 1, 0].map((i) => [i, v, undefined, 1, undefined]);
  expect(log).toEqual([[0, 0], ...cleanup(0), [1, 0], ...cleanup(1), [1, 1], ...cleanup(1)]);
});

it('releases a deep tree newest first, each part once, although its cleanups dispose of it again', () => {
  const log: number[] = [],
    depth = 300;
  const other = root((d) => {
    effect(() => onCleanup(() => log.push(-1)));
    return d;
  });
  const nest = (n: number) =>
    effect(() => {
      onCleanup(() => {
        log.push(n);
        stop();
        other();
      });
      if (n < depth) nest(n + 1);
      onCleanup(() => log.push(1000 + n));
    });
  const stop = root((d) => {
    nest(0);
    return d;
  });
  stop();
  const down = Array.from({ length: depth + 1 }, (_, n) => 1000 + n),
    up = Array.from({ length: depth }, (_, n) => depth - 1 - n);
  expect(log).toEqual([...down, depth, -1, ...up]);
});
