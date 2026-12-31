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
  object per effect or memo and one wrapper closure per memo; until Quant 1.8.0 also one per effect. After 9806600, creating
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
first runs and `untracked` with no closure, both in 1.5.1. Since 1.7.0 `untracked(fn, arg)` passes an argument, so the core
needs neither a closure nor a variable beside the call to hand over an owner or the props of a component.
Since 1.8.0 `effect(fn, context)` gives the owner to one function that all effects share: 168 → 120 bytes an effect. A memo
keeps its closure: a context for computeds would cost every signal 4 bytes.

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
3. If it is refused after that, the refusal is dropped. A refusal of the current question goes to `fail`.
4. Without a question, nothing is awaited.
5. No error of the code around the question is lost:

| Where it is thrown                                   | Where it goes                                                                                            |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `ask`, before it returns its promise                 | Whoever changed what it reads. What it had begun is aborted, and it is asked again with the next change. |
| `take`                                               | `fail`: the wish did not come true.                                                                      |
| `take`, after it has itself caused the next question | An unhandled rejection. `fail` would speak of the next question.                                         |
| `late`, `fail`                                       | An unhandled rejection.                                                                                  |
| A refusal, or an error in `take`, without `fail`     | An unhandled rejection.                                                                                  |

**Missing semantics**: An effect knows when it runs again. A promise does not know that its effect has.

**Witness**: "takes the answer to the last question alone" in `tests/jsx.test.ts`, and "lets go of every resource but the
one of the last wish" in `tests/async-cases.test.ts`, and the four tests "S-02" there for the errors, for `take` that asks
again and for a listener of the abort that does. The second one describes a fault of the hand-written "Keep the
screen on", found by reading it: switched on, off and on again before the browser had answered, it lost the first lock and
never released it.

**User-level solutions**: A counter or a flag beside every request. The search did so without the
abort, and "Keep the screen on" without the release.

**Kernel**: None. It is an effect, `onCleanup` and an `AbortController`.

**Known limits**: `take`, `late` and `fail` run after the effect, so they have no owner: an effect made there is not
released, and `onCleanup` there does nothing. No use needs it.

What is promised of a resource that comes late is that `late` is called with it, once. That it is then free is for `late` to
see to: an error in it is reported, and not tried again. An answer that `take` could not take is not given to `late`, since
nobody knows how much of it was taken.

**Corrected on 2026-12-29**: until then an error in `late`, and one in `take` after it had caused the next question, were
dropped without a word, and a question that threw left its signal as it was.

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

---

The cases below were judged on 2026-12-29, when the object card was made cheaper. This time the code was searched for what
is written by hand around `effect`, `computed` and `memo`, whether or not anything was missing. Their witnesses are in
`tests/sync-cases.test.ts`. Nothing was added.

---

## S-07 Acting on a change, not on a value

**Where**: `there` in `src/app/ui/sheet.ts`, twice: a card comes folded, and the time bar makes room, when an object is
chosen after none was. Another object in the same card is no such change.

**Candidate**: `on(source, (is, was) => …)`, an effect that is given the previous value and can skip its first run.

**Requirement**: The work runs once for each time that the answer changes, and not when only what it follows from has.

**Witness**: "S-07": an effect that reads a computed of the question. Quant stops at a computed whose value is the same.

**Why not**: It passes point 1 and fails point 2. A variable beside the effect is the previous value, and `effect` of
`rxcore.ts` already hands it over as `prev`. The cutoff of the kernel does the rest without either.

**Status**: closed, not added.

---

## S-08 Holding the last value while nobody looks (pause)

**Where**: `said` in `src/app/objects/finder.ts` (a card that fades keeps its words), the time field in
`src/app/ui/settings.tsx` (a closed panel does not follow the clock), the explanation in `src/app/ui/card.tsx`.

**Candidate**: `paused(when, fn)` for a value, or a boundary that stops every effect inside it while it is hidden.

**Requirement**: While it is not shown, the old value stays, and a change of what it followed from runs neither it nor
anything that only it read. Once shown, it is up to date at once.

**Witness**: "S-08": a computed that returns `prev` before it reads anything else. It then depends on the switch alone, and
the sources that it had are not even evaluated.

**What it still costs**: The turn into the pause and out of it is a run each, in which its dependencies are changed. A source
that others read works on for them. The write to a source costs what it costs with no reader.

**Why not**: For a value it passes point 1 and fails point 2. For a subtree it fails point 4: effects would have to be held
back and run later, which changes what `effect` promises. There is also little to gain: with the settings closed, the
panels take 12 µs for a second of the clock, and 36 µs with them open.

**Status**: closed, not added. Reopen if a hidden part of the page shows up in a profile of a frame and its values cannot
be held one by one.

---

## S-09 State that begins again with something else

**Where**: `explained` in `src/app/ui/card.tsx`: every object begins with its explanation closed. It is written as in the
witness.

**Candidate**: A derived signal that can be written, and is set back when its source changes.

**Requirement**: With another source the state is at its beginning, and nobody sees the new source with the old state.

**Witness**: "S-09": a computed that makes a new signal for each source. It meets the second half too, which an effect that
sets the signal back does not promise:

|                                       | An effect sets it back                       | A computed makes a new signal         |
| ------------------------------------- | -------------------------------------------- | ------------------------------------- |
| What a frame shows is of one object   | Yes, both happen before the next frame       | Yes                                   |
| What any reader sees is of one object | No: another reader may run before the effect | Yes, if it reads through the computed |
| The state belongs to the object       | By the order of runs                         | By itself                             |

The card had the effect until 2026-12-29, which was weaker than this requirement: it held only by the order in which the
effects ran.

**Why not**: It fails point 1, with one use, and point 2.

**Status**: closed, not added.

---

## S-10 An answer that holds for a time

**Where**: `passage`, `waiting` and `weighed` in `src/app/objects/finder.ts`: when it rises and sets, when to look again,
and whether another light is near. Each is dear to work out and stays true for minutes or hours of the sky.

**Candidate**: `held(key, from, to, fn)`, a memo that knows until when its value stands.

**Requirement**: The answer is kept while the time is between its limits and the question is the same, in both directions of
time.

**Witness**: "S-10": a computed that returns `prev` while it holds. Whatever reads it is not run.

**Why not**: It passes point 1 and fails point 2: no owner is asked for anything. What the three would share is one
comparison, and they differ in all else: the limits, the key, and what is said when there is no answer.

**Status**: closed, not added.

---

## S-11 Equality of one's own, and rows by their place

**Where**: `sameSeen` and `sameFacts` in `src/app/objects/finder.ts`; the rows of `Facts` in `src/app/ui/card.tsx`.

**Candidates**: An `equals` option for `memo`; a list that keeps its rows by index.

**Witness**: "S-11": a computed that returns `prev` when the new value says the same.

**Why not**: Returning `prev` is how Quant spells an equality, and it can compare what matters to the reader and not all that
has changed: the card compares the name of the phase of the Moon, not its lit part. The rows fail point 1: there is one such
list, and its number of rows is fixed.

**Status**: closed, not added. Reopen the list if a second one of changing length is written at every frame.

---

## S-12 Work that is shared by the cutoffs

**Where**: The object card. At every frame each of its texts ran again, because each read the sky itself.

**Requirement**: What hangs on a source that changes at every frame runs only when its own answer may be another. Of the
three costs of a change this is about the last two:

- **finding out** whether an answer has changed: still paid at every frame, by each small computed that reads the source;
- **passing it on**: stops at the first computed whose answer is the same;
- **the work of the reader**: not done then.

**What helped**: No primitive. The questions with few answers became computeds of their own (whether it is up, whether it is
low, which way it goes, its magnitude as it is written), and what hangs on them reads those. What is weighed only when a
measurement arrives reads the measurement, and takes the rest with `peek`.

**Measured** on a CI machine, what the open card adds to a frame, with the names of the sky no longer drawn anew each time:
Jupiter 0.32 → 0.07 ms and 20.2 → 2.2 kB of garbage, the Moon 0.30 → 0.08 ms, Vega 0.24 → 0.08 ms. The larger part of it was
the names, which are no part of the graph. What is left is mostly the first of the three costs and the turn of the view.

**Rule**: Between a source that changes at every frame and dear work, put a computed with few answers, if asking is much
cheaper than the work. Use `peek` only for
what the work may take as it was at the moment of its cause, and say so beside it.

**Status**: closed in user code.

---

The cases below were judged later on 2026-12-29, after a search for work that the app starts by hand and not by a signal.
`rxcore.ts` was not changed for them.

---

## S-13 The last wish, asked for by a hand

**Where**: `follow` in `src/app/objects/finder.ts` (an object related to the chosen one) and `pick` in
`src/app/ui/search.tsx` (a row, or Enter). Both wait for a tile of the survey and then choose.

**Candidate**: `latestTask({ take, late, fail })` with `run`, `cancel` and `pending`: the inside of `latest` without its
effect, which `latest` would then be built on.

**Requirement**: Of several wishes the last one comes true, in whatever order they are answered. Whatever is chosen or closed
meanwhile lets go of it. If the last one cannot be had, the reader is told, and can ask for the same again.

**What was wrong**: Each place compared the state before and after the wait, which says whether something has *happened*
meanwhile and not whether something else was *asked for*. Of two related objects the first to arrive was chosen, and of
two rows the last to arrive. A row was chosen also after the search had been closed. A tile that did not come was an
unhandled rejection.

**Witness**: `tests/last-wish.test.ts`, and "a search that was closed" in `checks/panels.mts desk`.

**User-level solution**: `lastWish` in `src/app/objects/lastWish.ts`. A wish is a function that brings what is needed and
returns what to do then. It is kept in a signal, and that signal is the question of a `latest`.

**Why not in the core**: It passes point 1 and fails point 2. A signal in front of `latest` gives `run` and `cancel`, and all
that S-02 promises of errors and of asking again from within. `pending` has no reader. The split would leave two
primitives with one contract, to save one effect for each of two uses that live as long as the page.

**Known limits**: What is let go is not done, but it is still fetched: `ensure` takes no signal of abort, and its tile is kept
for later, as every tile is. Nothing is freed either. An answer that holds a resource belongs to `latest` with its `late`.
A batch does not weaken the promise: it is over before any answer can be heard.

**Status**: closed as a plain function beside its users. Reopen if a wish has to run where no effect can be made, or if
someone has to see whether it is pending.

---

## S-14 What a component makes besides its elements

**Where**: `sheet` and `divider` in `src/app/ui/sheet.ts`: effects, a `ResizeObserver` and animations.

**Candidate**: `using(resource, release)`: gives back the resource and releases it with the owner.

**Requirement**: When a component is taken away, nothing that it made goes on.

**What was wrong**: The effects were those of Quant, which know no owner. The card stands in a `Show`: had it been made a
second time, the first one would have gone on moving an element that is no longer on the page. This has not happened yet,
since the card is made once.

**Witness**: `tests/sheet-owner.test.ts`.

**Why not**: `using` is `onCleanup` in one line. It fails point 3: it has no semantics of its own.

**Rule**: What is called while a component is made takes `effect` from `rxcore.ts` and gives back with `onCleanup`. The
`effect` of Quant is for modules that live as long as the page.

**Status**: closed, not added. The core had what was needed, and it was not used.

---

## S-15 One at a time, and owning an answer

**Where**: One at a time: the reading of the eye in `src/app/input/controls.ts`, of the sky behind an object in
`src/app/objects/finder.ts`, and of the twinkling in `src/app/runtime/stillness.ts`. Owning an answer: `Awake` in
`src/app/ui/device.tsx`, the prepared air in `src/app/runtime/move.ts`, the landscape in `src/render/frame.ts`.

**Candidates**: `singleFlight(request)`, which passes over a call while the last one is under way. `acquire`, a `latest` that
also releases the answer it has taken.

**Why not**: `singleFlight` passes point 1 and fails point 2. The three share a flag and a `finally`; each has its own rule of
when it is time again. They run at every frame, where a call that is passed over must cost nothing, and a flag does.
`acquire` fails point 1. The three release at different times: the lock when it is no longer wanted, the air unless it
was handed over, the landscape once the GPU is done with it. Only the first is what `acquire` would do.

**Status**: closed, not added. Reopen `acquire` with a second resource that is released just when its question changes.
