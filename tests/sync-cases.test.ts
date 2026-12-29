// The witnesses of spec/rxcore-cases.md, S-07 to S-11: what the panels do by hand around effects and memos, done with the
// public primitives of Quant. While these pass, src/jsx/rxcore.ts needs nothing more.
import { batch, computed, effect, peek, read, set, signal } from 'reflex-quant';
import { expect, it } from 'vitest';

it('S-07: acts when the answer changes, not when what it follows from does', () => {
  const chosen = signal<string | undefined>(undefined),
    there = computed(() => read(chosen) !== undefined),
    acts: boolean[] = [];
  effect(() => {
    acts.push(read(there));
  });
  for (const next of ['Vega', 'Jupiter', undefined, 'Moon']) set(chosen, next);
  expect(acts).toEqual([false, true, false, true]);
});

it('S-08: holds its value while it is not shown, and nothing behind it is worked out', () => {
  const shown = signal(true),
    clock = signal(0),
    seen: string[] = [];
  let runs = 0;
  const dear = computed(() => {
    runs++;
    return 'at ' + read(clock);
  });
  const text = computed<string>((prev) => {
    // The switch first: what is not read is not followed.
    const is = read(shown);
    return is || prev === undefined ? read(dear) : prev;
  });
  effect(() => {
    seen.push(read(text));
  });
  set(shown, false);
  for (let t = 1; t <= 5; t++) set(clock, t);
  expect([seen, runs]).toEqual([['at 0'], 1]);
  set(shown, true);
  expect([seen, runs]).toEqual([['at 0', 'at 5'], 2]);
});

it('S-09: begins again with another source, and is never seen with the old state', () => {
  const chosen = signal('Vega'),
    opened = computed(() => {
      read(chosen);
      return signal(false);
    }),
    seen: string[] = [];
  effect(() => {
    seen.push(`${read(chosen)} ${read(read(opened))}`);
  });
  set(peek(opened), true);
  set(chosen, 'Jupiter');
  expect(seen).toEqual(['Vega false', 'Vega true', 'Jupiter false']);
});

it('S-10: keeps an answer while it holds, whichever way the time goes', () => {
  const now = signal(5),
    who = signal('Vega');
  let asked = 0,
    readers = 0;
  const answer = computed<{ of: string; from: number; to: number } | undefined>((last) => {
    const t = read(now),
      of = read(who);
    if (last?.of === of && t >= last.from && t < last.to) return last;
    asked++;
    return { of, from: t - 2, to: t + 10 };
  }, undefined);
  effect(() => {
    read(answer);
    readers++;
  });
  for (const t of [6, 14, 4, 3]) set(now, t);
  expect([asked, readers]).toEqual([1, 1]);
  set(now, 2);
  expect([asked, readers]).toEqual([2, 2]);
  set(who, 'Moon');
  expect([asked, readers]).toEqual([3, 3]);
});

it('S-11: takes for the same what says the same', () => {
  const lit = signal(0.6),
    waxing = signal(true);
  let readers = 0;
  const phase = (of: number) => (of > 0.985 ? 'full' : 'not full');
  const seen = computed<{ lit: number; waxing: boolean } | undefined>((last) => {
    const next = { lit: read(lit), waxing: read(waxing) };
    return last && phase(last.lit) === phase(next.lit) && last.waxing === next.waxing ? last : next;
  }, undefined);
  effect(() => {
    read(seen);
    readers++;
  });
  for (const next of [0.61, 0.7, 0.9]) set(lit, next);
  expect(readers).toBe(1);
  batch(() => {
    set(lit, 0.99);
    set(waxing, false);
  });
  expect(readers).toBe(2);
});
