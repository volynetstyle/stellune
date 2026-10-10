# Application state

`app.ts` is the composition root. Each call creates independent domain stores,
connects their command ports to one scene controller, and creates read-only sky
projections. Components access that instance through `useAppStore()`; there is
no global store instance.

| Module           | Responsibility                                          |
| ---------------- | ------------------------------------------------------- |
| `time.ts`        | UTC time, calendar day, draft input, speed and playback |
| `observer.ts`    | Geographic position, coordinate drafts and validation   |
| `camera.ts`      | Projection, field of view, camera mode and orientation  |
| `optics.ts`      | Optical mode, exposure and limiting magnitude           |
| `layers.ts`      | Visibility of scene layers                              |
| `selection.ts`   | Catalog search, selected object and focus commands      |
| `panels.ts`      | Panels, footer and responsive UI defaults               |
| `preferences.ts` | Language preference and locale-dependent functions      |

Each factory declares its own compiled `createStore`. The Vite transform must
run for both client builds and SSR. All domain stores, projections and actions
use the Reflex store runtime.

## Renderer boundary

Stores receive small command ports from `sceneController.ts`. Their actions
update domain state and issue explicit commands through those ports. The
controller keeps the renderer in a closure, synchronizes its initial settings
on attachment, disposes replaced renderers and releases resources on teardown.

Renderer snapshots flow in the other direction: one action updates time,
camera, selection and the controller's private `sceneState.ts` source. These
writes do not invoke renderer commands. Camera readouts subscribe to camera
fields rather than to the whole sky snapshot.

Direct field writes publish reactive changes. Use domain methods when a change
must also reach the renderer. For coordinated changes to several domains, use
`model.batch(() => { ... })`, which is implemented with `action`. Preferences
restoration and lab presets use this boundary.

## Derived sky and ownership

`sky.ts` exposes read-only projections over engine snapshots and domain state.
Night events use a separate projection whose dependencies are the UTC calendar
day, observer position and loaded calculator. Camera frames and changes within
the same UTC day do not invalidate that projection.

Locations, catalogs, selections, dates and snapshots are atomic `leaf` values;
replace them to publish changes. Locale-dependent getters capture the locale
when read. Panel defaults stay deterministic until client initialization.

`AppSpace` owns the composed instance with `useOwned`. Disposal first releases
the renderer and its private source, then sky projections and all domain
stores. Renderer detach and application disposal are idempotent.
