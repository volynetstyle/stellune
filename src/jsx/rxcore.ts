// The reactive core dom-expressions asks for ("rxcore"), on Quant. Quant tracks and delivers but does not own: an effect
// made inside another outlives it. A scope is what it lacks: the list of what to undo when the effect around it runs
// again or goes away.
import { computed, dispose, effect as react, peek, read, untracked } from 'reflex-quant';

type Scope = (() => void)[];
let current: Scope | undefined;

function within<T>(scope: Scope, fn: () => T): T {
  const outer = current;
  current = scope;
  try {
    return fn();
  } finally {
    current = outer;
  }
}
function release(scope: Scope) {
  while (scope.length) scope.pop()!();
}

export const getOwner = () => current;
/** Runs when the effect or root around the caller runs again or is disposed. */
export const onCleanup = (fn: () => void) => void current?.push(fn);

export function root<T>(fn: (dispose: () => void) => T): T {
  const scope: Scope = [];
  return within(scope, () => untracked(() => fn(() => release(scope))));
}

/**
 * `fn` receives what it last returned. Everything made in a run is undone before the next one. The first run is over when
 * this returns, as the runtime relies on to keep neighbouring insertions in order: Quant puts off an effect made inside
 * another, but brings a computed up to date on demand.
 */
export function effect<T>(fn: (prev: T) => T, initial?: T): void {
  const scope: Scope = [];
  let value = initial as T;
  const run = computed(() => {
    release(scope);
    return (value = within(scope, () => fn(value)));
  });
  const handle = react(() => void read(run));
  peek(run);
  onCleanup(() => {
    dispose(handle);
    dispose(run);
    release(scope);
  });
}

export function memo<T>(fn: () => T): () => T {
  const scope: Scope = [];
  const cell = computed(() => {
    release(scope);
    return within(scope, fn);
  });
  onCleanup(() => {
    dispose(cell);
    release(scope);
  });
  return () => read(cell);
}

export const untrack = untracked;
export const createComponent = <P, R>(component: (props: P) => R, props: P): R => untracked(() => component(props));
/** Later sources win; getters stay getters, so the props stay live. */
export const mergeProps = (...sources: object[]): object =>
  Object.defineProperties({}, Object.assign({}, ...sources.map((s) => Object.getOwnPropertyDescriptors(s))) as PropertyDescriptorMap);
/** No hydration: the static pages carry no component markup. */
export const sharedConfig = {};
