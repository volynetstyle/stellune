// JSX ownership for reflex-quant 1.6.1. Quant tracks dependencies and schedules watchers.
// Each run owns its effects, memos and cleanups until its next run or disposal.
import { computed, dispose, effect as react, read, untracked, type Computed, type Effect } from 'reflex-quant';

// An owner links to the previous stack. A lone cleanup needs no wrapper.
// Further cleanups share a block whose first entry may also be an owner.
type Cleanup = (arg?: undefined) => void;
type Block = [Owner | Cleanup, ...Cleanup[]];
type Stack = Owner | Cleanup | Block | undefined;

class Owner {
  made: Stack;
  before: Stack;
  // An effect starts undefined. Its first run sets null until react() returns.
  node: Effect | Computed<unknown> | null | undefined;
  /** Previous result for an effect, disposer for a root. */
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

// One tracking boundary covers all descendants. Detach before calling user code
// so a reentrant disposal cannot replay the same stack.
function release(owner: Owner) {
  if (owner.made !== undefined) untracked(() => unwind(owner));
}

function unwind(owner: Owner) {
  let item = owner.made;
  owner.made = undefined;
  let failed = false,
    first: unknown;
  while (item !== undefined) {
    if (Array.isArray(item)) {
      for (let i = item.length - 1; i > 0; --i) {
        try {
          const fn = item[i] as Cleanup;
          fn(undefined);
        } catch (error) {
          if (!failed) first = error;
          failed = true;
        }
      }
      item = item[0];
    }
    try {
      if (typeof item === 'function') item(undefined);
      else {
        // Only published effects and memos are linked. Stop each before its children.
        dispose(item.node!);
        if (item.made !== undefined) unwind(item);
      }
    } catch (error) {
      if (!failed) first = error;
      failed = true;
    }
    item = typeof item === 'function' ? undefined : item.before;
  }
  if (failed) throw first;
}

/** Release the previous run in the outer scope. Restore that scope even on failure. */
function run(owner: Owner): unknown {
  // A single cleanup is common on rerun. Detach it before calling user code.
  const previous = owner.made;
  if (previous !== undefined) {
    if (typeof previous === 'function') {
      owner.made = undefined;
      untracked(() => previous(undefined));
    } else untracked(() => unwind(owner));
  }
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

/** Use an owner as an identity token. The stack is internal. */
export const getOwner = () => current;
/** Runs when the effect or root around the caller runs again or is disposed. */
export function onCleanup(fn: () => void) {
  if (current === undefined) return;
  const prev = current.made;
  if (prev === undefined) current.made = fn;
  else if (Array.isArray(prev)) prev.push(fn);
  else current.made = [prev, fn];
}

export function root<T>(fn: (dispose: () => void) => T): T {
  const owner = new Owner(fn);
  owner.value = () => release(owner);
  return untracked(() => run(owner)) as T;
}

/** W6 runs nested effects synchronously. Reject a deferred first run to preserve insertion order. */
export function effect<T>(fn: (prev: T) => T, initial?: T): void {
  const owner = new Owner(fn, initial);
  let watcher: Effect;
  try {
    watcher = react(() => {
      if (owner.node === undefined) owner.node = null;
      // A function result is the next prev. Quant would interpret it as a cleanup.
      owner.value = run(owner);
    });
  } catch (error) {
    // W5 stops the watcher even when another callback failed after our successful run.
    // Its children are still ours.
    try {
      release(owner);
    } catch {
      // Preserve the original delivery error, as in Quant.
    }
    throw error;
  }
  if (owner.node === undefined) {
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

/**
 * Asks again whenever what `ask` reads has changed, and takes the answer to the last question alone. The signal of a
 * question is aborted by the next one, or at the end: an answer that comes after that goes to `late`, to free what it
 * holds, and an error is dropped. Without a question there is nothing to wait for. Returns whether an answer is awaited.
 */
export function latest<T>(
  ask: (signal: AbortSignal) => Promise<T> | undefined,
  take: (answer: T) => void,
  { late, fail }: { late?: (answer: T) => void; fail?: (error: Error) => void } = {},
): () => boolean {
  let awaited: AbortController | undefined;
  effect(() => {
    const request = new AbortController(),
      { signal } = request,
      answer = ask(signal);
    if (!answer) return;
    awaited = request;
    onCleanup(() => {
      awaited = undefined;
      request.abort();
    });
    void answer
      .then((value) => (signal.aborted ? late?.(value) : take(value)))
      .catch((error: Error) => {
        if (signal.aborted) return;
        if (!fail) throw error;
        fail(error);
      })
      .finally(() => {
        if (awaited === request) awaited = undefined;
      });
  });
  return () => awaited !== undefined;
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
