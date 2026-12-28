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

---

## What a candidate for `rxcore.ts` must show

S-01 set the bar, and everything after it is held to the same one. The default answer is no.

1. **Need.** The same semantics are already written by hand in two or more places that ship. A use that is only planned
   does not count.
2. **It needs the owner.** It cannot be written correctly outside: it depends on the run that is current, on its next run
   or on its disposal. What works without `current` is a plain function and belongs next to its users.
3. **Semantics.** What happens on an error, an abort, a disposal and a call from within itself is stated, and each has a
   test that fails without the solution.
4. **No kernel change.** It is built on the public primitives of Quant and leaves `effect`, `memo` and ownership as they
   are.
5. **Cost.** What it adds to a use, and to code that does not use it, is known.

The cases below were judged on 2026-12-28, when the planetarium began to ask services outside its site. Their witnesses
are in `tests/async-cases.test.ts` and `tests/jsx.test.ts`. S-02 was already in the core. Nothing was added.

---

## S-02 The answer to the last question (`latest`)

**Where**: `latest` in `src/jsx/rxcore.ts`, since ee8f472 and 90922c1. Used for the landscape, the maps of the Milky Way
and the Moon, the move to another place, the time zone, the article of an object, the count of the offline copy and the
real air. Two hand-written copies of it were left and now use it as well: the search for a place, which counted its
questions, and "Keep the screen on".

**Requirement**: A question depends on signals. When one changes, or the owner is disposed:

1. The previous question is aborted before the next one is asked.
2. An answer to it that still comes is not taken. If it holds a resource, it is given to `late` to be freed.
3. Its error is dropped. An error of the current question goes to `fail`, or is reported as unhandled.
4. Without a question, nothing is awaited.

**Missing semantics**: An effect knows when it runs again. A promise does not know that its effect has.

**Witness**: "takes the answer to the last question alone" in `tests/jsx.test.ts`, and "lets go of every resource but the
one of the last wish" in `tests/async-cases.test.ts`. The second one describes a fault of the hand-written "Keep the
screen on", found by reading it: switched on, off and on again before the browser had answered, it lost the first lock and
never released it.

**User-level solutions**: A counter or a flag beside every request. The search did so without the
abort, and "Keep the screen on" without the release.

**Kernel**: None. It is an effect, `onCleanup` and an `AbortController`.

**Known limits**: `take`, `late` and `fail` run after the effect, so they have no owner: an effect made there is not
released, and `onCleanup` there does nothing. No use needs it. An error thrown by `late` is dropped.

**Cost**: One effect for a use, one `AbortController` and one promise chain for a question. All of its questions are
network requests, GPU work or the browser's own prompts, which cost thousands of times more. Nothing for other code.

**Status**: closed in user code, in `rxcore.ts`. It passes all five points.

---

## S-03 A kept answer first, then the fresh one

**Where**: The air of a place, which the device may hold from an earlier visit (`src/services/ask.ts`).

**Candidate**: `latest` that takes several answers to one question, from an `AsyncIterable`.

**Requirement**: The kept answer is there at once, the fresh one replaces it, and neither is shown for another question.

**Witness**: "S-03" in `tests/async-cases.test.ts`, without a new primitive: what is here is taken inside the question,
before it returns its promise, so it cannot come late.

**Why not**: It fails points 1 and 2. No place in the app shows both answers. For the air it would be worse: each answer
computes the tables of the atmosphere anew and changes the sky, so the reader would see two changes in place of one. The
sky begins with the air that was remembered, and the service layer decides on one answer: the fresh one if it comes in 3 s,
otherwise the kept one.

**Status**: closed, not added. Reopen if two places have to show a kept answer that arrives asynchronously, and then the
fresh one.

---

## S-04 A wish shown before it is granted (optimistic state)

**Where**: The place asked for (`state.place`) and the place where the sky stands (`standing`), in
`src/app/runtime/move.ts`. "Keep the screen on" in `src/app/ui/device.tsx`.

**Candidate**: `optimistic(truth) → [shown, propose]`: an overlay on a signal, dropped when its work settles.

**Requirement**: The control shows the wish at once. A refusal takes it back to what holds. A refusal of an earlier wish
does not touch a later one.

**Witness**: "S-04" (two tests) in `tests/async-cases.test.ts`, with `latest` alone: the wish is a signal, the work is its
question, `fail` sets it back, and the refusal of an earlier wish is dropped by S-02.

**Why not**: It fails points 2 and 3. What is left beside `latest` is one line in `fail`, and that line differs: the place
is set back to where we stand, the switch to off. The hard part of a general primitive is several wishes under way at once
over a truth that changes meanwhile, with the order in which they are undone. The app has one wish at a time and no server
that keeps state for it, so there is nothing to take the right order from and no way to test it honestly.

**Status**: closed, not added. Reopen if a list or a record is changed by several independent requests at once.

---

## S-05 One request for all who wait

**Where**: Tiles of the star survey, chunks of the ephemeris and now the services: `SharedReads` in `src/shared.ts`, moved
there from `src/astro/`.

**Requirement**: Those who ask for the same while it is under way share it. Whoever leaves gets their own abort at once.
The request stops when the last one leaves.

**Witness**: "asks once for all who wait, and stops when the last of them leaves" in `tests/services.test.ts`.

**Why not**: It passes point 1 and fails point 2. It is not reactive: it knows signals of abort, not of Quant, and two of
its three users are not in the view. The abort that `latest` gives is all that ties it to an owner.

**Status**: closed as a plain class outside the JSX layer.

---

## S-06 Whether work is under way, one at a time, and asking again

**Where**: `seek` in `src/app/places/choose.ts`, `act` in `src/app/ui/device.tsx`, "online" in
`src/app/runtime/liveAir.ts`.

**Candidates**: `action` with a signal of being under way; a retry or refresh handle on `latest`; a signal of an event of
the window.

**Witness**: "S-06" in `tests/async-cases.test.ts`: a signal that the question reads asks it again.

**Why not**: `action` fails points 1 and 2. The two uses mean different things by a second press: one ignores it, the other
stops the first. What they share is `set(…, true)`, `try` and `finally`. A handle to ask again is a signal that the question
reads. Listeners of the window live as long as the page.

**Status**: closed, not added.
