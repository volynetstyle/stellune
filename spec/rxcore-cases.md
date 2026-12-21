# rxcore cases

Stellune uses reflex-quant (Quant) as its reactive kernel. `src/jsx/rxcore.ts` adds
what dom-expressions needs on top of it. This file records each place where Stellune
needed semantics that Quant did not give it. Quant gets a new primitive only when a
case here shows it is needed. Most cases should close with no change to the kernel.

Each case has the same sections:

- **Where**: the Stellune code and the commits where the need arose.
- **Requirement**: what must hold, in terms of observable behaviour.
- **Missing semantics**: what the kernel did not provide at the time.
- **Witness**: a test that fails without the solution.
- **User-level solutions**: the solutions available without changing the kernel, and
  what each costs.
- **Kernel**: the smallest kernel semantics that would cover the case, or why none is
  needed.
- **Status**: open, closed in user code, or closed in the kernel.

---

## S-01 Ownership

**Where**: `src/jsx/rxcore.ts`, through these commits:

- ec0f750: the panels moved to JSX on Quant, and the core was added.
- 9806600: the runs became cheaper, using a local patch that exported `untrackedCall`.
- d441d81: moved to Quant 1.5.1 and dropped the patch.
- fe99cf8: cleanups moved to a stack of blocks, and the rollback was fixed.

**Requirement**: A run of an effect, memo or root owns everything it creates: nested
effects, memos and `onCleanup` callbacks. When that run is repeated or disposed:

1. What it created is released in reverse order. Each child is stopped before its own
   children are released.
2. Everything is released even if a cleanup throws, and the first error is passed on.
3. Release happens untracked, and the outer owner is restored even on failure.
4. If the first run fails, what it had created is undone. The same holds when the run
   itself succeeded but `effect()` throws because another watcher failed in the same
   drain (Quant's rule W5). In that case the caller must not keep half-made UI.
5. A nested effect runs before `effect()` returns, so DOM insertion order matches
   creation order.

**Missing semantics**: Quant tracks dependencies and schedules watchers. It has no
notion of an owner or a parent, and no `onCleanup` scoped to a run. Its own cleanup is
the function returned by an effect. dom-expressions needs to return a previous value
from an effect instead, so that slot cannot be used for cleanup (see the comment in
`effect()`).

Up to Quant 1.4.0, two more things were missing. Both were closed in the kernel, by
1.5.1:

- An effect created while another effect was running was put off, which broke
  requirement 5. ec0f750 worked around it with a computed beside each such effect.
- `untrackedCall` existed inside Quant but was not exported, which cost a closure per
  component (9806600 patched it in).

**Witness**: `tests/jsx-rollback.test.ts`.

- "rolls back a completed body when another watcher fails in the same drain" covers
  requirements 2 and 4. Before fe99cf8, a parent whose run succeeded kept its child
  effect, memo and cleanups after a sibling watcher failed.
- "rolls back only the last set of children after a self-write and a sibling failure"
  checks that only the children of the last run are undone.
- "rejects a deferred first run inside a drain…" covers requirement 5. Together with
  the `batch()` case in `tests/jsx.test.ts`, it pins the one place where Quant still
  defers.

**User-level solutions**:

- An Owner stack in user code, as in `rxcore.ts` today (about 150 lines). Each owner
  keeps a linked stack. A lone cleanup is stored bare and further ones share an array.
  `effect()` wraps `react()` and catches its error to release the children. Cost: one
  object per effect or memo and one wrapper closure per watcher. After 9806600, creating
  a component outside optimised code took 51 ns instead of 90, and a root took 225 bytes
  instead of 337. fe99cf8 made the cleanup storage smaller still; it was not measured on
  its own.
- A computed beside each nested effect, to force a synchronous first run. It was used
  in ec0f750 and dropped in d441d81. It cost a node per effect and is no longer needed.
- A patch of the Quant build. It was used in 9806600 and dropped in d441d81. It ties the
  app to one Quant build.

**Kernel**: None needed now. Ownership is a policy of the view layer: dom-expressions
wants it, and the physics and render state of Stellune do not use it. Everything above
is built on public primitives: `effect`, `computed`, `dispose`, `untracked` and `read`.
Two semantics of the kernel carry this case and must stay as they are:

- A first run is synchronous outside `batch()`, nested ones included.
- When `effect()` throws, it has already disposed its own watcher, even when its
  callback succeeded (W5). The core then only has to release the children.

If a later case also needs scoped cleanup outside the JSX layer, reopen this one. The
candidate primitive would be an owner hook, `onDispose` of the running watcher. It must
not be a full owner tree.

**Status**: closed in user code. Two parts are closed in the kernel: synchronous nested
first runs and `untracked` with no closure, both in 1.5.1.
