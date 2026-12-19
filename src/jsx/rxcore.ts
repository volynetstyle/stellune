// The reactive core dom-expressions asks for ("rxcore"), on Quant. Quant tracks and delivers but does not own: an effect
// made inside another outlives it. An Owner is what it lacks: what was made in a run, undone when the run is repeated or
// its maker goes away.
import {
  computed,
  dispose,
  effect as react,
  peek,
  read,
  untrackedCall,
  type Computed,
  type Effect,
} from 'reflex-quant';

/**
 * A root, an effect, a memo or a cleanup. The node in `watcher` or `cell` also tells which: an owned Owner with neither is
 * a cleanup (a root is never owned). What an owner has made is a list from the latest back: the order to undo it in.
 */
class Owner {
  made: Owner | undefined;
  before: Owner | undefined;
  watcher: Effect | undefined;
  cell: Computed<unknown> | undefined;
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
  for (; made !== undefined; made = made.before)
    try {
      // The maker stops before what it made, so that nothing undone here can wake it.
      if (made.watcher !== undefined) dispose(made.watcher);
      if (made.cell !== undefined) dispose(made.cell);
      if (made.made !== undefined) release(made);
      if (made.watcher === undefined && made.cell === undefined) untrackedCall(made.fn, undefined as never);
    } catch (error) {
      if (!failed) first = error;
      failed = true;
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
  return untrackedCall(run, owner) as T;
}

/** One run of an effect, as a computed that keeps its owner for a value: Quant hands it back at the next run. */
function step(owner: Owner): Owner {
  owner.value = run(owner);
  return owner;
}

/**
 * `fn` receives what it last returned. The first run is over when this returns, as the runtime relies on to keep
 * neighbouring insertions in order. Quant puts off an effect made while another runs, but brings a computed up to date on
 * demand: such an effect runs as a computed, and the effect only watches it. Any other is one node.
 */
export function effect<T>(fn: (prev: T) => T, initial?: T): void {
  const owner = new Owner(fn, initial);
  let ran = false;
  // Returns nothing: Quant would take a function for a cleanup.
  const watcher = react(() => {
    ran = true;
    if (owner.cell === undefined) step(owner);
    else read(owner.cell);
  });
  owner.watcher = watcher;
  if (!ran) {
    const cell = (owner.cell = computed(step, owner));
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
  const owner = new Owner(fn);
  // Not computed(run, owner): from the second run on Quant hands over the last result, not the owner.
  const cell = computed(() => run(owner) as T);
  owner.cell = cell;
  own(owner);
  return () => read(cell);
}

export { untracked as untrack } from 'reflex-quant';
/** Calls the component with its props; what it reads is not tracked. */
export const createComponent = untrackedCall;
/** Later sources win; getters stay getters, so the props stay live. */
export const mergeProps = (...sources: object[]): object =>
  Object.defineProperties(
    {},
    Object.assign({}, ...sources.map(Object.getOwnPropertyDescriptors)) as PropertyDescriptorMap,
  );
/** No hydration: the static pages carry no component markup. */
export const sharedConfig = {};
