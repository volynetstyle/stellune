// The reactive core dom-expressions asks for ("rxcore"), on Quant. Quant tracks and delivers but does not own: an effect
// made inside another outlives it. An Owner is what it lacks: what was made in a run, undone when the run is repeated or
// its maker goes away.
import { computed, dispose, effect as react, read, untracked, type Computed, type Effect } from 'reflex-quant';

/**
 * A root, an effect, a memo or a cleanup. `node` also tells which: an owned Owner without one is a cleanup (a root is
 * never owned). What an owner has made is a list from the latest back: the order to undo it in.
 */
class Owner {
  made: Owner | undefined;
  before: Owner | undefined;
  node: Computed<unknown> | Effect | undefined;
  /** `value` is what a run hands to `fn`: the last result of an effect, the dispose function of a root. */
  constructor(
    readonly fn: (value: never) => unknown,
    public value?: unknown,
  ) {}
}
let current: Owner | undefined;

function own(made: Owner) {
  if (current === undefined) return;
  made.before = current.made;
  current.made = made;
}

/** Undoes everything, then throws the first error if a cleanup threw. */
function release(owner: Owner) {
  let made = owner.made,
    failed = false,
    first: unknown;
  owner.made = undefined;
  for (; made !== undefined; made = made.before) {
    const { fn, node } = made;
    try {
      // The maker stops before what it made, so that nothing undone here can wake it.
      if (node !== undefined) dispose(node);
      if (made.made !== undefined) release(made);
      if (node === undefined) untracked(() => fn(undefined as never));
    } catch (error) {
      if (!failed) first = error;
      failed = true;
    }
  }
  if (failed) throw first;
}

/** One run of a root, an effect or a memo. A run that throws leaves nothing behind. */
function run(owner: Owner): unknown {
  if (owner.made !== undefined) release(owner);
  const outer = current;
  current = owner;
  try {
    return owner.fn(owner.value as never);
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
  own(new Owner(fn));
}

export function root<T>(fn: (dispose: () => void) => T): T {
  const owner = new Owner(fn);
  owner.value = () => release(owner);
  return untracked(() => run(owner)) as T;
}

/**
 * `fn` receives what it last returned. The first run is over when this returns, as the runtime relies on to keep
 * neighbouring insertions in order. Quant runs an effect before it returns, also one made while another runs; only an open
 * batch() puts it off, and so no UI may be made in one.
 */
export function effect<T>(fn: (prev: T) => T, initial?: T): void {
  const owner = new Owner(fn, initial);
  let ran = false;
  // Returns nothing: Quant would take a function for a cleanup.
  const watcher = react(() => {
    ran = true;
    owner.value = run(owner);
  });
  if (!ran) {
    dispose(watcher);
    throw new Error('rxcore: UI cannot be created inside batch()');
  }
  owner.node = watcher;
  own(owner);
}

export function memo<T>(fn: () => T): () => T {
  const owner = new Owner(fn);
  const cell = computed(() => run(owner) as T);
  owner.node = cell;
  own(owner);
  return () => read(cell);
}

export { untracked as untrack } from 'reflex-quant';
/** Calls the component with its props; what it reads is not tracked. */
export function createComponent<P, T>(fn: (props: P) => T, props: P): T {
  return untracked(() => fn(props));
}
/** Later sources win; getters stay getters, so the props stay live. */
export const mergeProps = (...sources: object[]): object =>
  Object.defineProperties(
    {},
    Object.assign({}, ...sources.map(Object.getOwnPropertyDescriptors)) as PropertyDescriptorMap,
  );
/** No hydration: the static pages carry no component markup. */
export const sharedConfig = {};
