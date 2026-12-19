// The reactive core dom-expressions asks for ("rxcore"), on Quant. Quant tracks and delivers but does not own: an effect
// made inside another outlives it. An Owner is what it lacks: what was made in a run, undone when the run is repeated or
// its maker goes away.
import { computed, dispose, effect as react, peek, read, untracked, type Computed, type Effect } from 'reflex-quant';

/** A root, an effect, a memo or a cleanup. What an owner has made is a list from the latest back: the order to undo it in. */
class Owner {
  made: Owner | undefined = undefined;
  before: Owner | undefined = undefined;
  watcher: Effect | undefined = undefined;
  cell: Computed<unknown> | undefined = undefined;
  cleanup: (() => void) | undefined = undefined;
}
let current: Owner | undefined;

function own(made: Owner) {
  if (current === undefined) return;
  made.before = current.made;
  current.made = made;
}

/** Undoes everything, then throws the first error if a cleanup threw. */
function release(owner: Owner) {
  let made = owner.made, failed = false, first: unknown;
  owner.made = undefined;
  for (; made !== undefined; made = made.before)
    try {
      // The maker stops before what it made, so that nothing undone here can wake it.
      if (made.watcher !== undefined) dispose(made.watcher);
      if (made.cell !== undefined) dispose(made.cell);
      if (made.made !== undefined) release(made);
      if (made.cleanup !== undefined) untracked(made.cleanup);
    } catch (error) {
      if (!failed) first = error;
      failed = true;
    }
  if (failed) throw first;
}

/** One run of an effect or a memo. A run that throws leaves nothing behind. */
function run<T>(owner: Owner, fn: (prev: T) => T, prev: T): T {
  if (owner.made !== undefined) release(owner);
  const outer = current;
  current = owner;
  try {
    return fn(prev);
  } catch (error) {
    release(owner);
    throw error;
  } finally {
    current = outer;
  }
}

export const getOwner = () => current;
/** Runs when the effect or root around the caller runs again or is disposed. */
export function onCleanup(fn: () => void) {
  const owner = new Owner();
  owner.cleanup = fn;
  own(owner);
}

export function root<T>(fn: (dispose: () => void) => T): T {
  const owner = new Owner();
  return untracked(() => run(owner, () => fn(() => release(owner)), undefined as T));
}

/**
 * `fn` receives what it last returned. The first run is over when this returns, as the runtime relies on to keep
 * neighbouring insertions in order. Quant puts off an effect made while another runs, but brings a computed up to date on
 * demand: such an effect runs as a computed, and the effect only watches it. Any other is one node.
 */
export function effect<T>(fn: (prev: T) => T, initial?: T): void {
  const owner = new Owner();
  let value = initial as T, ran = false;
  // Returns nothing: the value is not news to Quant, and a function would be taken for a cleanup.
  const step = () => {
    ran = true;
    value = run(owner, fn, value);
  };
  const watcher = react(() => (owner.cell === undefined ? step() : read(owner.cell) as void));
  owner.watcher = watcher;
  if (!ran) {
    const cell = (owner.cell = computed(step));
    try {
      peek(cell);
    } catch (error) {
      dispose(watcher);
      dispose(cell);
      throw error;
    }
  }
  own(owner);
}

export function memo<T>(fn: () => T): () => T {
  const owner = new Owner();
  const cell = computed(() => run<T>(owner, fn, undefined as T));
  owner.cell = cell;
  own(owner);
  return () => read(cell);
}

export const untrack = untracked;
export const createComponent = <P, R>(component: (props: P) => R, props: P): R => untracked(() => component(props));
/** Later sources win; getters stay getters, so the props stay live. */
export const mergeProps = (...sources: object[]): object =>
  Object.defineProperties({}, Object.assign({}, ...sources.map((s) => Object.getOwnPropertyDescriptors(s))) as PropertyDescriptorMap);
/** No hydration: the static pages carry no component markup. */
export const sharedConfig = {};
