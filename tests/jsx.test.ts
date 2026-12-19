// The reactive core under the JSX runtime (src/jsx/rxcore.ts): ownership, which Quant leaves to its host.
import { read, set, signal } from 'reflex-quant';
import { expect, it } from 'vitest';
import { createComponent, effect, memo, mergeProps, onCleanup, root } from '../src/jsx/rxcore.ts';

it('undoes what a run made before the next run and at the end', () => {
  const outer = signal(0), inner = signal(0), log: string[] = [];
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
  const a = signal(0), log: string[] = [];
  root(() => effect(() => {
    const n = read(a);
    effect(() => {
      effect(() => void log.push('innermost ' + n));
      log.push('inner ' + n);
    });
    log.push('outer ' + n);
  }));
  set(a, 1);
  expect(log).toEqual(['innermost 0', 'inner 0', 'outer 0', 'innermost 1', 'inner 1', 'outer 1']);
});

it('hands an effect what it last returned', () => {
  const a = signal(1), seen: number[] = [];
  root(() => effect<number>((prev) => {
    seen.push(prev);
    return prev + read(a);
  }, 10));
  set(a, 5);
  expect(seen).toEqual([10, 11]);
});

it('keeps the reads of a component out of the effect that creates it', () => {
  const a = signal(1);
  let made = 0;
  root(() => effect(() => {
    createComponent(() => {
      made++;
      return read(a);
    }, {});
  }));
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
  const props = mergeProps({ x: 0, y: 1 }, { get x() { return read(a); } }) as { x: number; y: number };
  set(a, 7);
  expect([props.x, props.y]).toEqual([7, 1]);
});
