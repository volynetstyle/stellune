// S-14 in spec/rxcore-cases.md: a card that is taken away leaves nothing behind that still moves it (src/app/ui/sheet.ts).
import { set, signal } from 'reflex-quant';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { selected } from '../src/app/state/shown.ts';
import { sheet } from '../src/app/ui/sheet.ts';
import { root } from '../src/jsx/rxcore.ts';

const watched = new Set<object>();
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 640);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private readonly own = new Set<object>();
      observe(el: object) {
        this.own.add(el);
        watched.add(el);
      }
      disconnect() {
        for (const el of this.own) watched.delete(el);
      }
    },
  );
});
afterEach(() => {
  set(selected, undefined);
  vi.unstubAllGlobals();
});

const element = () =>
  Object.assign(new EventTarget(), {
    style: {},
    classList: { toggle: () => {} },
    hidden: false,
    offsetHeight: 100,
    scrollTop: 0,
  });

it('S-14: a card that is made again is the only one that follows', () => {
  const open = signal(false);
  const make = () => {
    const el = element();
    const stop = root((stop) => {
      sheet(open, () => {}).attach(el as unknown as HTMLElement);
      return stop;
    });
    return { el, stop };
  };
  const first = make();
  set(selected, 1);
  first.el.scrollTop = 50;
  set(selected, 2);
  expect([first.el.scrollTop, watched.has(first.el)]).toEqual([0, true]);

  first.stop();
  expect(watched.size).toBe(0);
  const second = make();
  first.el.scrollTop = second.el.scrollTop = 50;
  set(selected, 3);
  expect([first.el.scrollTop, watched.has(first.el)]).toEqual([50, false]);
  second.stop();
});
