// JSX ownership for reflex-quant 1.6.1. Quant tracks dependencies and schedules watchers.
// Each run owns its effects, memos and cleanups until its next run or disposal.
import { computed, dispose, effect as react, read, untracked, type Computed, type Effect } from 'reflex-quant';

// An owner links to the previous stack. A lone cleanup needs no wrapper.
// Further cleanups share a block; only its first entry may be an owner.
type Cleanup = (arg?: undefined) => void;
type Block = (Owner | Cleanup)[];
type Stack = Owner | Cleanup | Block | undefined;

class Owner {
  made: Stack;
  before: Stack;
  // An effect starts undefined. Its first run sets null until react() returns.
  // Once disposed, it links to the parent while unwind() is among the children.
  node: Effect | Computed<unknown> | Owner | null | undefined;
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

// untracked() takes no argument. This passes one without a closure: it is set just before the call and
// taken before any user code, so a reentrant call cannot see it.
let passed: Owner | undefined;
function take(): Owner {
  const owner = passed!;
  passed = undefined;
  return owner;
}
const unwindPassed = () => unwind(take());
const runPassed = () => run(take());

// One tracking boundary covers all descendants.
function release(owner: Owner) {
  if (owner.made === undefined) return;
  passed = owner;
  untracked(unwindPassed);
}

// Newest first, each owner stopped before its children. Stacks are detached before user code runs,
// so a reentrant disposal cannot replay them. Neither recursion nor a stack: disposed owners link back.
function unwind(owner: Owner) {
  let item: Stack = owner.made,
    parent: Owner | undefined,
    failed = false,
    first: unknown;
  owner.made = undefined;

  for (;;) {
    while (item === undefined) {
      if (parent === undefined) {
        if (failed) throw first;
        return;
      }
      const done: Owner = parent;
      item = done.before;
      parent = done.node as Owner | undefined;
      done.node = undefined;
    }

    const block: Block | undefined = Array.isArray(item) ? item : undefined;
    const entry = (block === undefined ? item : block.pop()) as Owner | Cleanup;
    if (typeof entry === 'function') {
      if (block === undefined || block.length === 0) item = undefined;
      try {
        entry(undefined);
      } catch (error) {
        if (!failed) first = error;
        failed = true;
      }
    } else {
      dispose(entry.node as Effect | Computed<unknown>);
      entry.node = parent;
      parent = entry;
      item = entry.made;
      entry.made = undefined;
    }
  }
}

/** Release the previous run in the outer scope. Restore that scope even on failure. */
function run(owner: Owner): unknown {
  release(owner);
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
  passed = owner;
  return untracked(runPassed) as T;
}

/** W6 runs nested effects synchronously. Reject a deferred first run to preserve insertion order. */
export function effect<T>(fn: (prev: T) => T, initial?: T): void {
  const owner = new Owner(fn, initial);
  let watcher: Effect;
  try {
    watcher = react(() => {
      owner.node ??= null;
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
 *
 * `fail` hears that the question was refused, or that `take` could not take the answer. Every other error of the three is
 * an unhandled rejection, and so is every error without `fail`. One in `ask` itself goes to whoever changed what it reads.
 */
export function latest<T>(
  ask: (signal: AbortSignal) => Promise<T> | undefined,
  take: (answer: T) => void,
  { late, fail }: { late?: (answer: T) => void; fail?: (error: Error) => void } = {},
): () => boolean {
  let awaited: AbortController | undefined;
  effect(() => {
    const request = new AbortController(),
      { signal } = request;
    // Before it asks: what a question began is stopped also if it then throws.
    onCleanup(() => {
      awaited = undefined;
      request.abort();
    });
    const answer = ask(signal);
    if (!answer) return;
    awaited = request;
    const refuse = (error: Error) => {
      if (!fail) throw error;
      fail(error);
    };
    void answer
      .then(
        (value) => {
          if (signal.aborted) return late?.(value);
          try {
            take(value);
          } catch (error) {
            // Taking it may have asked the next question, of which `fail` would then speak.
            if (signal.aborted) throw error;
            refuse(error as Error);
          }
        },
        (error: Error) => {
          if (!signal.aborted) refuse(error);
        },
      )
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
