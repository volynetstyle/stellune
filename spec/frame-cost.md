# Frame cost audit, 2026-12-18

**The bookkeeping of a frame is sound: nearly all of the cost is shader arithmetic, in six places.** A steady frame makes
no buffers, textures or bind groups, waits for no readback, and spends 0.5–1.1 ms on the main thread. On the GPU the
limits are the 16 bands of the Moon's disc, the sky map while time runs fast, the quadrature over a planet, the pixel
integral of stars, the veil in the display pass and the meter's reading of every pixel. Nothing was optimised here. This
is the control that later changes are held against.

| Control | |
| --- | --- |
| Source | `master` at `e28ea44`, tree of `src` `3b981828` |
| Machine | i5-1235U, Iris Xe (driver 32.0.101.6129), Chrome 159, Node 25.2, Windows 10, AC power |
| Raw numbers | [baseline/e28ea44.json](baseline/e28ea44.json): passes, calls, memory, main thread, allocations, hashes of 15 reference frames |
| Sizes | Monitor 1920 × 1080. Phone 390 × 844 at 3×, which is 1170 × 2532 pixels **on the same Iris Xe** |

No real phone was measured. The phone columns show how cost grows with pixels, not what a phone takes.

## How it is measured

```
pnpm bench:baseline                   # everything, with nothing else running
pnpm bench:baseline --only gpu,calls  # some parts; the others stay if the sources are the same
pnpm bench:parts --group moon --picture
```

- Frames are submitted back to back, so that the GPU keeps its clock. Between the frames of a display the clock drops and
  a pass takes several times as long. Two complete runs of the baseline agreed within 1.6 %.
- `bench:parts` compares variants of one build, or several checkouts, in fresh pages and in reversed order every other
  round. [ablations.mts](../checks/ablations.mts) holds the parts of this build. A part taken out gives an upper bound
  on what a change there can gain. Parts overlap on the GPU, so the rows do not add up.
- `--picture` also compares every pixel of the scene, the points and the Moon with the control. The targets are compared
  with the eye just adapted, because the scene is stored times the exposure of the moment it was drawn.
- `pnpm check:invariants` compares the 15 reference frames, the page as shown and the catalogue. It did not run on
  `e28ea44`: the search button was hidden and the eye's state had grown to 48 values. With the check repaired, a replay
  matches its recording: scene and mask exactly, points within their blend order.

## What a frame costs

GPU, ms, median. *Still*: only twinkling changes. *Turning*: the view moves, so the scene is drawn again. *New sky*: the
whole sky map is made again in each frame, the worst case of fast time. Since 2026-12-29 a new sky is
mixed and not computed: see [the sky while time runs](#the-sky-while-time-runs-2026-12-29).

| Scene | Monitor: still | turning | new sky | Phone size: still | turning | new sky |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Day, 70° | 2.0 | 4.2 | 9.0 | 2.8 | 5.5 | 8.2 |
| Night, 120° | 5.3 | 8.9 | **20.6** | 4.7 | 8.2 | 14.2 |
| Night, 12° | 5.2 | 7.2 | 9.0 | 5.5 | 8.2 | 9.6 |
| Moonlight, 70° | 3.0 | 5.8 | 13.2 | 3.6 | 6.9 | 11.7 |
| Moon, 0.6° | 6.9 | **16.5** | **18.3** | 8.6 | **35.1** | **37.5** |
| Jupiter, 0.05° | 6.8 | 8.7 | 9.7 | 13.3 | 15.7 | **16.9** |

Bold: no room in the 16.7 ms of a 60 Hz display.

| Pass, ms | Monitor | Phone size | Runs |
| --- | ---: | ---: | --- |
| `scene` | 1.6–3.4, Moon 9.6 | 2.2–3.0, Moon 26.4–27.1 | when the view, the sky or the light changes |
| `display` | 1.3–2.8 | 2.0–4.1 | every frame |
| `points` | 0.03–3.3 | 0.02–1.9, Jupiter 8.3 | every frame |
| `meter …` | 2.6–3.5 | 2.5–4.0 | every frame of a magnified view, from a field of about 12° |
| `sky map`, all tiles in view | 0.6–11.2 | 0.6–5.9 | when the Sun or Moon has moved |
| `spectral sky`, `sky harmonics` | 0.4–0.6 | 0.4–0.6 | with the sky map |
| `cull stars` / `modulate stars` | 0.05–0.41 / 0.02–0.25 | 0.04–0.32 / 0.02–0.16 | one of them every frame |
| `adapt` | 0.07–0.17 | 0.07–0.14 | every frame |

## Findings, by what they can give

**Exact**: the same pixels, shown with `--picture` or by construction. **Bound**: the picture changes, so a change needs a
stated limit against an independent reference before it is made.

| # | Where | Upper bound of the gain, ms | Kind |
| --- | --- | --- | --- |
| 1 | [moonDisc](../src/render/shaders/scene.wgsl) multiplies 16 bands one at a time, through indexed access | **3.6 of 16.5; 11.7 of 35.5** (phone size), turning view of the Moon | **Exact, shown. [Done](#first-pass-findings-1-and-8)** |
| 2 | [visibleTiles](../src/render/sky.ts) takes sky tiles that the ground hides wholly: 63 % by day, 44 % of a wide night | 2.4 of 9.2 by day, **4.1 of 20.8** at night; 1.0 and 1.8 (phone size), with a new sky | **Exact below the horizon, shown. [Done](#2-sky-behind-the-ground)** |
| 3 | [surfacePixel](../src/render/shaders/surface.wgsl): a 10 × 6 quadrature at nearly every pixel of a planet | 2.0 of 6.8; 7.2 of 13.3 | Bound |
| 4 | The quadrature runs again in each still frame, where only twinkling and exposure have changed | as 3, in still views | To be shown |
| 5 | [moffatPixel](../src/render/shaders/points.wgsl): the exact integral of a star over a pixel | 2.3 of 5.3; 1.0 of 4.8 | Bound |
| 6 | The veil in [display.wgsl](../src/render/shaders/display.wgsl), for each pixel in each frame | 0.8 by day, 1.0 in moonlight, 1.7 at the Moon (phone size) | Bound |
| 7 | The [meter](../src/render/shaders/meter.wgsl) reads the cached scene and the Moon again in each still frame | 1.5 + 1.7 at the Moon, 1.6 at Jupiter (phone size) | **Exact, shown. [Done](#7-the-meter)** |
| 8 | Code for waves and spots on planets, though no planet has any | 0.3; 1.0 | **Exact, shown. [Done](#first-pass-findings-1-and-8)** |
| 9 | Zodiacal light by day | 0.2; 0.3 | Bound: the last bit of a pixel now and then. [Done](#shortcuts-with-the-same-picture-2026-12-30) |
| 10 | Stars by day: 631 groups culled, the points target cleared, stored and read with nothing in it | about 0.3 | Exact, if no star can be seen |
| 11 | Full culling in each frame while time runs at its natural rate | 0.15 | Bound: directions change by a fraction of a pixel |
| 12 | The lunar target is drawn and kept for a nebula without the Moon | 15.8 MiB; 22.6 MiB (phone size); time not measured | **Exact, shown. [Done](#12-the-lunar-target)** |
| 13 | `adapt` runs for ever after time stops, with no test of convergence | 0.1 | Exact from the fixed point on |
| 14 | [screenLoss](../src/render/shaders/scene.wgsl): 2,304 points of 16 bands in a pixel that holds a whole dark cloud | 0.95 of 8.2, wide night with Barnard 68 in view | Bound: 0.2 % of a pixel. [Done](#14-a-dark-cloud-within-a-pixel) |

### 1. The Moon's 16 bands

The disc takes 6.7 ms of the scene, 22.2 at phone size. The same arithmetic on four vectors of four takes 3.6 and 11.7 ms
less. The scene and the lunar target are equal in every pixel, at 0.6° and in the wide moonlit view. In the wide view it
gives nothing measurable, as the disc covers few pixels.

This shader answers to its form, not only to its work. Without the nebulae it is **slower** by 0.9 ms (4.3 at phone
size), without the Sun by 0.6 (2.9), in all rounds, with the same pixels. Registers are the likely cause and were not
examined. A change here has to be timed, not argued.

One limb for all bands would give nearly as much (3.3; 10.6), but it takes away the coloured edge that refraction gives
each band. It is not a candidate.

### 2. Sky behind the ground

At the control the tiles of the sky map were chosen by the view alone, though the landscape covers most of those below the horizon. The
time falls by less than their share. While time runs, the map is made in
equal parts over several frames, so a frame pays the whole of it only when the sky jumps or time runs very fast. At
1 h/s each frame of a sunset made 181 groups, and 54–57 % of the tiles in view are behind the ground there.

**Done for the tiles below the horizon.** The map has three readers, and a tile is left out only when none can reach it:

| Reader | Why it reads nothing there |
| --- | --- |
| The scene, four texels where the ground does not cover all of a pixel | Every texel of the photograph that the sampler can take is wholly covered. Each landscape records the elevation below which that holds, in 512 bins of azimuth |
| A star or a body, the texel behind it | None is drawn below the apparent horizon |
| The eye, 2,048 texels of its own | They belong to no tile and are always made |

- The ground was not opaque at first. BC7 stored 10 to 100 % of it as 254 of 255, and the Sun shone through a hill. That
  was a fault in the picture, and it was mended on its own before this change.
- Rogland's photograph has small openings down to −86°, in 20 of the 512 bins. The sky behind them is still made.
- `pnpm check:hidden` draws 184 views of the four landscapes twice, with nothing and with 10²⁰ cd/m² in the tiles that
  were not made. The scene, the mask and the eye are equal in every bit, and the stars in every pixel within 0.7 %, which is
  their blend order. The same light in the tiles that were made changes the scene in 130 views and the stars in 92.
- Five faults were put into the rule. The unit tests catch all of them and `check:hidden` catches four. It has no view
  for the fifth, a bright star just behind a ridge whose wings show over it.
- The 15 reference frames have the same scene and mask in every bit.

Between 39 and 54 % of the tiles in view are left out, by landscape. GPU, ms, with a new sky in each frame, three rounds:

| Scene | Monitor: before | after | Phone size: before | after |
| --- | ---: | ---: | ---: | ---: |
| Day, 70° | 8.8 | 7.5 | 7.9 | 7.4 |
| Night, 120° | 19.3 | 16.9 | 14.2 | 13.9 |
| Moonlight, 70° | 12.8 | 11.5 | 11.3 | 10.8 |

The sky map itself takes 1.3–2.2 ms less on the monitor and 0.5 at phone size. This is about half of the bound in the
table above, which also left out tiles behind mountains. Those stay, for the sake of the stars behind a ridge. A view at rest
gains nothing, because it makes no sky. The rule takes at most 0.1 ms on the main thread, and only when the view, the ground
or the horizon has changed.

### 3 and 4. A planet's disc

At 0.05° Jupiter's radius is about 11 widths of the seeing. The cheap formula for the inside of a disc applies only far
from the limb, so nearly all of the disc takes 60 nodes a pixel. Without the quadrature the pass falls from 2.37 to
0.33 ms, and from 8.30 to 1.14 at phone size. The image itself has no detail finer than the seeing, which covers 12
pixels on the monitor and 28 at phone size. Fewer nodes or a coarser grid are conceivable, but only against the Float64
quadrature of `check:field`, with its tolerances as they are.

### 5. Stars

The wide night draws 2.0 fragments a pixel in quads, 1.6 inside the sprites and 0.6 inside 3 pixels of a centre, where the
integral takes eight arctangents. At phone size these are 0.8, 0.6 and 0.2. Taking the profile at the centre of the pixel
instead brings back the 1 % swing of a star's light that the integral was introduced to remove. Smaller sprites give
nothing (under 0.1 ms).

### 6. The display

At phone size by day the pass takes 2.4 ms. A constant colour takes 0.4 and reading the two targets brings it to 1.1.
The veil is the largest part of the rest, 0.8. Around the Moon it sums 24 samples of the lit disc (1.4 ms). The other
parts are small: cones and rods 0.19, dither 0.16, colour adaptation 0.12–0.26, transfer function 0.07.

### 7. The meter

On the monitor the cost is spread: light 0.5–0.6, optics 0.6, retina 0.5, pooling 0.4, field 0.3, coarse grids 0.2 ms. At
phone size it is nearly all reading pixels: 2.0 ms for the light and 1.7 for the merge with the Moon. The scene and the
Moon do not change in a still view, and leaving out the points saves only 0.4 ms.

**Done.** The meter keeps the sum of the scene in each cell, and that of the Moon, and reads their pixels again only in a
frame that draws them. The points are still read in every frame. The grid follows from the view, the targets and the
size of a CSS pixel, and the scene is drawn again when any of them changes. GPU, ms a frame, three rounds against
`5307ed3`, with equal pictures and an equal state of the eye:

| View | Monitor: before | after | Phone size: before | after |
| --- | ---: | ---: | ---: | ---: |
| Moon, 0.6°, still | 6.85 | 6.36 | 8.54 | **5.71** |
| Jupiter, 0.05°, still | 6.51 | 6.27 | 12.31 | **10.83** |
| Moon, turning | 12.89 | 13.14 | 23.59 | 23.68 |
| Jupiter, turning | 8.44 | 8.63 | 14.82 | 14.85 |

- To keep the sums costs 0.2 ms on the monitor in a frame that draws the scene, and 5.0 MiB.
- A magnified view that follows a planet while time runs draws its scene in every frame, and gains nothing.
- `pnpm check:meter` goes through 25 events: turns, zooms, other targets, the ground, another sky, the eye. After each the
  sums that were kept are wiped and made again from the same frame, and every bit is equal. Four faults put into the rule
  are all caught. The scene and the mask of the 15 reference frames are equal in every bit.

### 12. The lunar target

The light of the Moon's disc has a target of its own. The pipeline that draws into it also held the emission fields and the
dark clouds, so a wide night with the Hα field in view drew, stored and kept a whole target with nothing in it.

**Done.** Fields and clouds have a pipeline without the discs, in the pass of two targets. The lunar target is made by the
first view that a disc reaches.

- `check:envelope`: the app keeps 195.8 → 188.4 MB in the wide night at 1280 × 720, as in views with nothing of the kind.
- `check:detail` moves a field and a cloud over the edge of the view: each frame is the one that draws everything
  everywhere, with the discs. The 15 reference frames are equal.
- The time was not measured on a real GPU. The rectangles of the fields are 0.2 % of the wide night, so the pass itself
  gains nothing that could be seen; what goes is clearing and storing the target.

### 14. A dark cloud within a pixel

A pass ends with its last pixel. In a view of 120° all of Barnard 68 falls in one to four of them, and each took a grid of up to
48 × 48 points. Now such a pixel sums 60 rings, each with the exact area that the pixel has of it. A pixel smaller than a third of the
cloud's radius keeps its grid.

Iris Xe, 1920 × 1080, `22d493a9` against the same with this change alone, four rounds in turn (2026-12-30), GPU medians, ms:

| Turning night, 120° | Scene pass | In each round | Frame |
| --- | --- | --- | --- |
| South, the cloud 2.3° over the horizon | 3.29 → 2.34 | −0.99, −0.92, −0.96, −0.96 | 8.20 → 7.28 |
| North, the same minute without it: the control | 2.26 → 2.28 | +0.03, +0.01, +0.02, +0.01 | 7.24 → 7.25 |

In twelve views from 0.2° to 120° at most 24 pixels differ, by 0.2 % at most, and the eye not at all. Against a radial integral in
Float64 the light that is missing is right to 0.09 % (`check:assets`, limit 0.5 %).

## First pass: findings 1 and 8

The bands of the Moon's disc are multiplied in fours (`d7def1d`). Planets without waves and spots have a pipeline
without that code, and the full one is compiled when a body needs it (`762b7dc`). The control is `47d7a30`: the six
scenes in a turning view at both sizes, three rounds in the order A B C A and back, medians in ms
([all passes](baseline/exact-pass-1.json)).

| | Control | Control again | Moon in fours | and planets |
| --- | ---: | ---: | ---: | ---: |
| Moon, `scene` | 9.56 | 9.56 | **5.96** | 5.96 |
| Moon, frame | 16.5 | 17.0 | **12.9** | 12.9 |
| Moon, phone size, `scene` | 26.80 | 26.82 | **15.15** | 15.15 |
| Moon, phone size, frame | 37.7 | 36.4 | **23.9** | 24.6 |
| Jupiter, `points` | 2.38 | 2.38 | 2.38 | **2.10** |
| Jupiter, phone size, `points` | 8.64 | 8.26 | 8.30 | **7.28** |

- In the other scenes a frame differs from the control by at most 0.23 ms with one exception, and the controls differ
  by up to 0.19. The exception is the night at 12° at phone size: +0.33 ms with the first change, +0.19 with both. It lies
  in the display and the meter, whose code is the same in all builds. No gain or loss is claimed there.
- The scene, the eye's state and the Moon are equal in every pixel in all twelve views. So are the points, except in the
  six where the control does not repeat itself, because many stars overlap. `check:invariants` passes there: they
  differ only within the order of blending.
- The first reference frame of that check was sometimes taken while the bar at the top of the page was fading. The
  control then failed against itself. The check now waits for the bar to go.

## Inventory

### Main thread and V8

| Callback, ms, median (p95) | Monitor | Phone size |
| --- | ---: | ---: |
| Time stopped | 0.5 (0.9) | 0.5 (0.9) |
| Time running, night | 0.6 (1.2) | 0.6 (1.2) |
| Turning | 1.1 (1.9) | 0.8 (1.4) |
| Day | 0.7 (1.2) | 0.8 (1.3) |
| Sunset at 1 h/s | 3.2 (3.7) | 3.2 (3.9) |
| Jupiter | 0.9 (1.7) | 0.7 (1.2) |

- Frames came every 16.7 ms in all of them.
- **No function of the app was deoptimised** while these were recorded. The warm-up of `bench:runtime` shows
  deoptimisations on first visits to a branch.
- Fast time was the only heavy case, and has changed twice since: see [the sky while time runs](#the-sky-while-time-runs-2026-12-29)
  and [the shortcuts](#shortcuts-with-the-same-picture-2026-12-30). The [Moon's photometry](../src/render/state.ts) is integrated once a minute of sky
  time, and at 1 h/s each frame is a minute: 1.1–1.2 ms a frame in `addRow`. The time tape takes another 0.3.
- Microbenchmarks: `observeSky` 10.5 µs, lighting with the lunar integral 427 µs, a star's direction 0.11 µs, its
  apparent place 0.03 µs.

### Allocation

Bytes a frame on the JS heap at 1280 × 720. *Steady* is after 60 s and more, when the numbers no longer fall; the first
4 s are what this table measured before.

| | `25bac9f`, steady | Now, steady | Ceiling | `25bac9f`, first 4 s | Now, first 4 s |
| --- | ---: | ---: | ---: | ---: | ---: |
| Time stopped | 2,772 | **1,123–1,151** | 1,500 | 5,404 | 3,550–3,897 |
| Time running | 22,522 | **19,873–19,927** | 22,000 | 27,706 | 25,340–25,409 |
| Day | 27,251 | **24,000–24,028** | 27,000 | 34,392 | 30,621–31,248 |
| Turning | 14,439 | **6,007–6,033** | 7,000 | 22,668 | 12,183–12,433 |

Until V8 has compiled what a frame runs, it makes an object of every number between two operations. This is most of the
difference between the two halves of the table, and no line of the source asks for it. In the first seconds a stopped and
a turning view are still above the old ceilings of 3,000 and 11,000. `check:alloc` now waits for the steady state, prints
both numbers and holds the steady one to the ceiling. It needs a real GPU, so CI does not run it.

What went, at equal output:

- `present` took its eight numbers of the whites apart with a rest element and spread them again: 0.8 KB in every frame.
- The labels made a view of a star's record for the magnitude of every named star, and passed a number on for each,
  in sight or not. They keep the magnitudes beside the places, and look first whether a star is in the image.
- The tape made a string, an array and a closure in each frame to find that nothing had changed. The compass went through
  its marks by a generator.
- Closures and iterators in the sky map, the scene's uniform and the lighting.

What is left:

| | Why |
| --- | --- |
| Stopped, 1.1 KB | The frame's WebGPU objects, and numbers that cross a call that was not inlined. No place in the source makes more than about 0.1 KB |
| Turning, 6.0 KB | The same, and the canvas: 1.0 KB for the compass, 2.9 for the labels and their projection, mostly numbers handed from call to call. 0.2 KB is the new basis of the view |
| Running, 19.9 KB, and day, 24.0 KB | The sky itself. `observe`, `apparentBody` and `starDirection` return a new sky for each instant, which its readers may keep. To reuse it would change who owns it, so it stays |

### WebGPU calls

| A frame | Passes: compute + render | Bind groups set | Writes | Bytes |
| --- | --- | ---: | ---: | ---: |
| Time stopped | 2 + 2 | 7 | 4 | 0.9 KB |
| Time running | 2 + 2 | 7 | 6 | 4.3 KB |
| Turning | 3 + 3 | 11 | 7 | 4.9 KB |
| Jupiter | 10 + 3 | 17 | 8 | 4.3 KB |
| Sunset at 1 h/s | 4 + 3 | 12 | 9 | 8.1 KB |

- One submission a frame. Nothing is created but the encoder and the view of the canvas.
- Readbacks: the eye's state about 4 times a second and the 32 KB grid behind the labels twice. Both are asynchronous,
  and no frame waits for them.
- The ten compute passes of a magnified view are steps that need each other's results. The small ones take 0.05–0.1 ms.

### Invalidation

The [graph](architecture.md) holds. A still view draws no scene and makes no sky, and a turn makes only the tiles that
come into view. The exceptions are findings 4, 10, 11 and 13. With time running, a magnified view that follows a
planet draws its scene in every frame, because the view moves.

### Data layout

- Star records are 36 bytes in HEALPix tiles, sorted by brightness within a tile, and the visible tiles are chosen on the
  CPU. Morton order would replace one spatial order with another.
- **Packing the records can gain at most the 0.41 ms of culling** at its worst, under 5 % of that frame. Nothing measured
  here asks for it.

### Memory

152–243 MiB on the GPU.

| MiB | |
| --- | --- |
| Milky Way | 42.7 |
| Multiple scattering | 32.0 |
| Landscape, compressed | 29.3 |
| Scene and points, `rgba16float` | 15.8 each; 22.6 at phone size |
| Lunar target, once a view has held a disc or a nebula | 15.8; 22.6 |
| Projected sources, instances, star records | 12.0, 8.0, 9.0 |
| Meter | 18.6, and 5.0 for the sums it keeps, allocated also where no view is ever magnified |
| Sky mask `r16float`, sky maps `rgba32float`, transfer table | 4.0 (5.7), 4.0, 2.0 |

### Texture formats

- The scene cannot leave `rgba16float` for `rg11b10ufloat`: it carries a fourth, scotopic channel.
- The sky map is `rgba32float` and is filtered by hand with four reads. The whole map costs the scene 0.4–0.5 ms at phone
  size. `rgba16float` was [rejected](scene-cost.md#open-limits), because the scotopic channel overflows near the Sun.
  Filtering in hardware is available here, but rounds its weights to 1/256.
- `shader-f16` was not tried.

### Branches in WGSL

- Pixels with and without a disc, nebula or dark cloud already have [separate pipelines](scene-cost.md#outcome).
- What diverges now is the choice between the formulas for a planet and the one between the core and the wings of a star.
  Both follow the geometry, and their cost is in findings 3 and 5. Dead code in a live shader costs more than divergence
  does (findings 1 and 8).

### Phones

Computed from sizes and formats, not measured:

- A still night at phone size stores the points (23.7 MB), reads the scene and the points (47.4) and stores the canvas
  (11.8): **83 MB a frame**, 2.5 GB/s at the 30 Hz the app draws at rest. A turning view also stores the scene and the
  mask (29.6) and, with the Sun or the Moon in sight, the lunar target (23.7).
- On a GPU with tile memory this traffic may matter more than the arithmetic above. Finding 12 has removed a whole target
  from it and finding 10 would remove another, and Iris Xe cannot show what that is worth.

## The sky while time runs, 2026-12-29

The map was the dearest thing in fast time: 3.3 ms of a frame by day and 9.1 on a wide night (monitor, `dce7213`), and
several times that on a weak phone. So the light was spread over several frames, and the sky lagged behind the hand on the
time bar. Nearly all of it was the same integral again: the observer stands still, so the sky of one source depends on the
heights of the view and of the source and on the azimuth between them, and on nothing else.

| | Before | Now |
| --- | --- | --- |
| A frame with a new sky | Integrals over 24–48 steps for every texel in view, 16 bands, for the Sun and for the Moon | Four kept skies of 33 × 256 texels mixed for each source, one read of them per texel in view |
| The light of the sky | Spread over several frames | Whole in every frame |
| Once per place | — | 71 skies, 64 bent steps each, a quarter or two a frame; since the next day 45, [between the frames](#what-is-prepared-between-the-frames-2026-12-30) |
| A jump to a height not made yet | As any frame | 8 quarters for the sky, less than half of an old frame; since the next day no more than there is time for |
| The light of the ground | Harmonics of the map, in each new sky | Read from the light field of the place |
| Memory | — | 8.0 MiB more; since the next day 4.7 |

On SwiftShader, ms, 640 × 360, the same runner before (`6928f95e`) and now (`b1daa103`):

| The passes of the sky | A new sky, before | now | The first one of a place, now |
| --- | ---: | ---: | ---: |
| Day, 70° | 668 | 1.3 | 290 |
| Night, 120° | 1,664 | 2.9 | 8 |
| Moonlight, 70° | 759 | 2.2 | 357 |

- The mixed sky is held to the one computed for its instant (`check:sky-table`): 0.6 % in luminance and 0.0012 in u′v′ at
  worst, noon to −28°, with 71 skies as with 45.
- The Moon's photometry, 1.1 ms on the main thread, runs in at most every tenth frame of fast time instead of each. It takes
  [0.6 of that](#shortcuts-with-the-same-picture-2026-12-30) since.
- The time bar is drawn in every refresh of the display, also in one that the sky has no frame for.
- All 71 skies together were the work of 15 old frames by day, once for a place. The 45 are that of 10.
- The tables of a place take 1.0 to 1.13 times as long as before: 11.6 s for 11.5 on an ARM runner, 22.2 for 19.6 on an x64
  one. The first order of scattering has four times the directions of before and twice the steps, but azimuths that share a
  ray now share the work along it.
- **No real GPU has timed this yet**, neither the Iris Xe nor a phone. The ratios are from SwiftShader.

## Shortcuts with the same picture, 2026-12-30

After the sky, the rest of a frame of fast time was gone through once more for work whose result is already known.

| | What | Gain | The result is the same |
| --- | --- | --- | --- |
| The Moon's photometry | All chords of the disc are divided alike, so the places on them, Lommel–Seeliger's factor and the place in the row of the law are one list and not 96. One half of the law's table is the other by reciprocity, and the disc shader takes the table of the integral instead of making it again | 1.41 → 0.83 ms on the main thread of an ARM runner. In fast time this falls on every tenth frame as one piece | Every number within 2e-8 in 224 skies from full to new Moon |
| Zodiacal light by day (finding 9) | None behind air of 1000 cd/m² and more | The scene pass of a day 25.0 → 22.9 ms in SwiftShader | 12 of the 15 reference scenes in every bit. At sunset one block of 8 × 8 pixels differs by the last bit of one pixel, 1.3e-5 of the brightest; in `noon` and `range` by 7e-9 |

All that the main thread does in a frame at phone size, with the styles, the layout and the paint, from Chrome's trace on an ARM
runner. Nothing reached the GPU. ms, before (`9832bb98`) and now:

| | Mean | 95 % of the frames within | 99 % |
| --- | ---: | ---: | ---: |
| A day a second: the Moon in every frame | 4.9 → 4.0 | 6.4 → 4.9 | 11.9 → 6.3 |
| Sunset, an hour a second | 2.6 → 2.5 | 4.2 → 3.8 | 5.0 → 4.5 |
| Night, an hour a second | 5.1 → 4.0 | 12.3 → 7.9 | 34.6 → 21.6 |
| Night, a hand on the time | 4.4 → 4.0 | 12.3 → 7.6 | 24.9 → 28.5 |
| Night, the clock running | 1.2 → 1.2 | 2.1 → 1.9 | 2.9 → 3.2 |

The two nights in motion came first in the page, while V8 still compiled, so their tails are mostly its work. The script is about
half of such a frame; the rest is the layout and the paint of the time bar and the commit of the three canvases.

Tried in the same way and left out, ms a frame in SwiftShader:

- The display reads the points only when one of them shows (finding 10, in part): −0.1 to −0.6 by day, but +1.1 in
  moonlight, twice. The Iris Xe decided against it, see below.
- A star that the sky hides from the eye is dropped before its spectrum is made: nothing in any scene.
- The heights and azimuths of a sky's texels computed once for a tile: nothing by day or night, −0.5 of 125 in moonlight.
- The whole sky map in one draw instead of the tiles in view: +2.1 to +4.9. The choice of tiles stays.
- Stars as octagons instead of squares: +24 of 729. The distance to a star's middle before anything else: 0.
- Polynomials for the inverse functions in the Moon's integral: −0.13 more, once in ten frames. Not worth two formulas.
- The hidden slider, which only the keyboard and a screen reader use, is not written in every frame: −0.15 of the 1.84 ms of the
  main thread at sunset, an hour a second. With the text of the clock held too it is −0.56, but the clock has to change, and
  then the bar is laid out anyway. It would have told a screen reader an old time. The whole time bar costs 0.74 of
  the 1.84, its tape 0.17, the turning ring 0.06.

Timed on the Iris Xe (2026-12-30, 1920 × 1080, three rounds in turn against `22d493a9`) and left out, with equal pictures. They are on the
branch `render/flatten-gpu`. The pass of the display, ms, with the change in each round:

| | Master | The eye as a uniform | With it, the points read only when one shows |
| --- | --- | --- | --- |
| Day | 1.68 | 1.71 (+0.03, +0.03, +0.03) | 1.79 (+0.10, +0.12, +0.11) |
| Moonlight | 1.98 | 1.98 (−0.01, 0.00, −0.01) | 2.09 (+0.08, +0.13, +0.14) |
| Wide night | 1.32 | 1.40 (+0.01, +0.07, +0.11) | 1.43 (+0.06, +0.14, +0.13) |

- The display, the scene and the points read the eye's state, 192 bytes, from a uniform and not from a storage buffer. In the
  display that is more than ten reads of memory a pixel. Qualcomm
  [prefers uniform buffers](https://docs.qualcomm.com/bundle/publicresource/80-78185-2/topics/mobile_best_practices.md) as
  long as those of a shader stay under 7,372 bytes together; here they are 0.8 to 1.8 KB. The scene and the points gain nothing either.
- The display does not read the points when none of them shows. The question costs more than the read, also by day.

A phone keeps its targets in tile memory and may tell otherwise. None has timed them.

Not made yet: the stars chosen before the scene and not between two render passes, which a tile GPU would feel most. The points
read the scene's mask, so choosing and drawing would have to be split first.

## What is prepared between the frames, 2026-12-30

A sky read from memory costs nothing, but it has to be there. Two kinds of work stood in the way of the frames: the tables of
another place or other air, a thousand units of what a third of a quarter of a sky takes, in 15 submissions; and the skies
themselves. On a slow GPU the frame behind one of those 15 came half a second late.

| | Before | Now |
| --- | --- | --- |
| The tables of a place | 15 submissions, each as soon as the last was done | Portions of any size, each a range of the grid's points, after a frame |
| How much after a frame | One or two quarters of a sky, or one of the 15 | What fits into 70 % of the time between two frames together with the frame, learnt from what the last ones took. It grows to that from below, and starts anew in another motion or with other work |
| In what order | The nearest heights | What the next frames need, by the way of the Sun and the Moon; the place that somebody waits for; every second height, which can stand in for its neighbours; the rest |
| The first frame in new air | Makes its skies itself | Has them: they come with the tables, around the heights of the sources there |
| Skies of a place | 71, 9.2 MiB, the light itself in half floats | 45, 5.8 MiB, its logarithm in 16 bits, mixed as fourth roots, which a cubic follows better in twilight: 37 % less to make |
| A frame that lacks more than there is time for | Makes all of it | Is mixed from every second height, if these are there: within 3.3 % for 95 % of the directions |
| At rest | 30 frames a second, whatever they wait for | 60 while a place is awaited; 30 or 20 if the GPU is so slow that this gets it there much sooner |

The app played on three modelled devices (`check:unseen --base`), ms, before (`624c1a24`) and now. "Between pictures" is what
the reader sees as a freeze.

| | 95 % between pictures | The longest | Late frames | The wait |
| --- | ---: | ---: | ---: | ---: |
| Iris Xe, other air at rest | 33 → 33 | 50 → 33 | 2 of 37 → 0 of 63 | 220 → 570 |
| The same, at an hour a second | 17 → 17 | 33 → 17 | 3 of 73 → 0 of 94 | 220 → 570 |
| A phone, a hand on the time of a page just opened | 17 → 17 | 33 → 17 | 12 of 297 → 0 of 300 | |
| Other air or another place, at rest | 117 → 33 | 133 → 33 | 14 of 47 → 0 of 67 | 730 → 1,220 |
| At an hour a second | 33 → 17 | 133 → 17 | 25 of 88 → 0 of 241 | 800 → 3,020 |
| At a day a second | 33 → 17 | 133 → 17 | 35 of 86 → 0 of 276 | 800 → 3,600 |
| Adreno 610, a hand on the time of a page just opened | 33 → 17 | 117 → 50 | 109 of 238 → 20 of 294 | |
| A day a second and back | 33 → 17 | 117 → 67 | 98 of 177 → 16 of 233 | |
| Other air or another place, at rest | 467 → 50 | 483 → 50 | 60 of 60 → 9 of 122 | 2,820 → 4,520 |
| At an hour a second | 100 → 33 | 467 → 33 | 69 of 69 → 352 of 419 | 2,830 → 7,500 |
| At a day a second | 467 → 33 | 467 → 33 | 55 of 55 → 444 of 526 | 2,830 → 9,570 |

- **The devices are models, and no real GPU has timed any of it.** A pass takes what its workgroups took in SwiftShader, times
  a factor: from the 145 ms of the tables on the Iris Xe, and for the Adreno 610 from the 2.3 s after which its driver gave up on
  them. The phone stands between them. What the budget does with a GPU does not hang on these numbers, for it measures.
- The price is the wait for other air, during which the old sky goes on.
- On a GPU whose frame alone takes 14 of the 16.7 ms, three units a frame is the least while a place is awaited: with none it would never
  come. There every fifth refresh goes without a new picture until it is there.
- The main thread has no more to do for it. In the frames of a change, by Chrome's trace at phone size on an ARM runner, 95 % stay
  within 4.0 ms at an hour a second (before 4.7), 5.2 at a day a second (7.4) and 2.6 at rest (10.4). The longest are the
  browser's own collections of garbage, as before.
- What a portion took is known only when the browser tells, and that is 1 to 3 ms later than it was done. The budget counts this as
  work: so it gives a little less than it could, never more.
- The mixed sky is as near to the one computed for its instant as before (`check:sky-table`): 0.6 % in luminance and 0.0011 in u′v′ at
  worst. The reference frames differ from those of 71 skies by at most 0.52 %, in twilight, and by two or three codes of 255.
- The light of a place kept on the device ([keptAir.ts](../src/app/runtime/keptAir.ts)) is checked for its 1.5 million numbers in parts
  between frames.

Tried and left out: a program for the skies that computes what the 16 bands share once and not for each four of them. 10 % slower
in SwiftShader. It might gain on a real GPU.

## What comes late, 2026-12-30

A landscape, the maps of the Milky Way and the Moon, the stars of a tile and the air of another place come when the network and
the GPU have them ready. The first of them held the frames up, and each changed the picture from one frame to the next.

| | Before | Now |
| --- | --- | --- |
| A landscape on the GPU | 36 submissions of 64 rows with all their blocks and one of all smaller levels, each as soon as the last was done | Portions of any size after the frames, by columns: at least a band of 2 MB, or two columns of workgroups |
| The maps | Bands of 4 MB, one after another | Bands of 2 MB, one after a frame |
| A map whose night has passed before it was there | Dropped, and read anew in the next | Comes |
| Whose turn it is | One place at a time | What the next frames need of the skies, then everyone who has asked, one after another ([turns.ts](../src/render/turns.ts)), then the rest of the skies |
| The picture when something has come | Another one at once | The last one gives way to it: 1/e of it is left after 0.2 s, nothing after 1.3 ([fade.ts](../src/render/fade.ts)) |
| At rest by day, or with the time stopped | 4 pictures a second, also then | Every refresh until the last picture is gone, then 4 a second again |
| The first picture of the page | At once | Out of the dark, in 0.4 s |

A unit of this work is a piece of a sky, 7.9 ms in SwiftShader on an ARM runner. By the same clock a megabyte of the photograph
takes 6.4 ms with the mip made of it, a megabyte of a map 1.1, and a workgroup of 64 blocks 0.133 in BC7 and 0.062 in ASTC. So a
landscape of 8192 × 2304 is 476 units in the one and 254 in the other, the maps are about seven, and the tables of a place a
thousand.

The app played on three modelled devices (`check:unseen --base`), ms, before (`b6dcd3c4`) and now:

| | 95 % between pictures | The longest | Late frames | The wait |
| --- | ---: | ---: | ---: | ---: |
| Iris Xe, another landscape at rest | 33 → 17 | 33 → 17 | 0 of 33 → 0 of 73 | 80 → 220 |
| The same, in a view that turns | 17 → 17 | 17 → 17 | 0 of 65 → 0 of 73 | 80 → 220 |
| A phone, at rest | 50 → 33 | 50 → 33 | 7 of 38 → 0 of 75 | 270 → 480 |
| In a view that turns | 50 → 17 | 50 → 17 | 11 of 72 → 0 of 122 | 300 → 1,030 |
| Adreno 610, at rest | 167 → 50 | 217 → 50 | 12 of 42 → 2 of 91 | 1,030 → 1,570 |
| In a view that turns | 167 → 33 | 217 → 33 | 12 of 72 → 132 of 198 | 1,030 → 2,780 |
| A day a second as the maps come | 17 → 17 | 67 → 67 | 16 of 233 → 20 of 233 | |

On an Iris Xe at 1920 × 1080 the same evening, `b6dcd3c4` against `8740cdba`, the app at its own pace, medians of three rounds. The
gaps are the longest of all rounds. For a first visit every opening had a new browser:

| | Before | Now |
| --- | ---: | ---: |
| Another landscape in a view that turns: the longest gap between pictures, and that of 99 % | 133, 58 ms | 23, 20 ms |
| From the asking until it is there, and of that on the GPU | 0.88, 0.35 s | 2.77, 2.23 s |
| Another landscape at rest, the time stopped: the longest gap | 254 ms, the pace of a still sky | 57 ms |
| From the asking until it is there, and of that on the GPU | 0.90, 0.23 s | 1.22, 0.54 s |
| The maps of the first night, two hours a second: the longest gap | 78 ms | 32 ms |
| A first visit: the first frame | 2.46 s | 2.54 s |
| The landscape after it | 1.05 s | 1.28 s |
| The longest gap of the opening | 99 ms | 93 ms |
| The display pass, and with the last picture over it at rest and turned | 1.71 ms | 1.71, 2.21, 2.39 ms |
| A frame by day in which nothing arrives (`bench:ab`; one of three triplets drifted by 22 %) | 2.10 ms | 2.09 ms |

- **The model of the Iris Xe is too fast.** Between the frames of a display its clock drops, and a unit took 0.3 to 0.8 ms there, a
  piece of a sky 0.37, not 0.13. In a view that turns a frame alone takes 7 to 8 of the 11.7 ms that it might take with this work.
  So three or four units fitted in, and the wait was 2.8 s where the model had 0.2. No phone has been timed.
- **So the share of a frame is 85 % instead of 70 while the reader waits** (`AWAITED_LOAD` in
  [presentation.ts](../src/app/runtime/presentation.ts)). The same GPU, in a view that turns, from the first work until it is there,
  medians of three rounds, and the longest gap between pictures of all rounds:

  | | 70 % | 85 % | 92 % |
  | --- | ---: | ---: | ---: |
  | Another landscape | 2.21 s, 24 ms | 0.59 s, 23 ms | 0.46 s, 22 ms |
  | Other air | 4.54 s, 42 ms | 1.01 s, 38 ms | 0.79 s, 39 ms |

  The gaps of other air are those of its first moment, with any share. Beyond 85 % little is gained, and a frame that comes to need
  more would be late. Both tables above were taken with 70 %. In the models the phone's wait in a view that turns goes from 1,030
  to 650 ms, and for other air at an hour a second from 3,020 to 1,920, with no late frame. The Adreno 610 has nothing to spare, and
  waits as long.
- The gap of a first visit is there in both builds, when the program that compresses the landscape has just been compiled. In one
  of six openings of this build a frame took 291 ms. Three openings in new browsers did not repeat it, and its cause is not known.
- The price is the wait for another landscape, during which the old one stays. On a GPU whose frame alone takes 14 of the 16.7 ms
  a frame is then late by 3 to 5 ms, and every sixth refresh goes without a new picture, instead of a dozen pictures up to
  217 ms apart.
- A map takes less than half a unit after a frame, so it neither has the budget raised for it nor takes the turn of the skies.
  At the price of a unit for each megabyte it did both, and the longest gap in thrown time was 100 ms on the Adreno 610 instead of
  67.
- Nothing is kept for a change until something new has come. Then the display pass runs once more with the inputs that it had, into
  a texture, before anything of the next frame is written: a canvas cannot be read back. So a frame in which nothing arrives does
  what it did before, and its picture is the same to the last bit.
- The new picture is drawn as always, and the last one over it in the same pass. At the end nothing is left of it.
- The observer never moves. So in a view that turns or zooms the last picture is read where its light came from, with the ground
  or, where the view holds only sky, with the stars. Against pictures mixed in Float64 it is 1.1 steps of 255 off at most
  (`check:arrivals`), and a last picture that stood still would be 50 to 160.
- What comes in several parts goes on evenly: the share falls exponentially, so it is the same whether one picture gives way or a
  mixture of two.
- A landscape made in portions of 1 to 128 units has the same blocks as one made at once, by the hashes of all its levels, in both
  formats.

## Planets with a map, 2026-12-31

The points pass in SwiftShader on an ARM runner at 960 × 540, ms, medians. "Even disc" is the same planet without its map:

| | Even disc | Map, all places in each pixel | Map, now |
| --- | ---: | ---: | ---: |
| Saturn at 0.03° | 17 | 83 | 35 |
| Saturn, the whole view | 44 | 396 | 115 |
| Jupiter at 0.05° | 22 | 20 | 18 |
| Jupiter, the whole view | 94 | 142 | 126 |
| Jupiter, a part of the disc | 21 | 189 | 166 |

- A pixel needs its 19 places of the map only where an edge of the globe, of a shadow or of the rings is within reach of the profile.
  Inside the globe seven do. Where a pixel has only rings, the profile is summed over them along one axis from a table of sums, and no
  place of the map is read. A pixel out of reach of all of it returns at once.
- The pictures are those of the independent observer within the same limits as before (`check:planet-maps`).

On the Iris Xe at 1920 × 1080, frames back to back, ms: the points pass, and the whole frame in brackets.

| | Even disc | Map, all places in each pixel | Map, now |
| --- | ---: | ---: | ---: |
| Saturn, the whole view | 1.8 (8.7) | 19.3 (26.1) | 8.2 (15.3) |
| Jupiter, the whole view | 4.3 (11.1) | 7.7 (16.0) | 6.2 (13.2) |
| Jupiter, a part of the disc | – | 7.9 (15.4) | 5.3 (12.9) |

## Stars that open with the view, 2026-12-31

One closes in, and there are more stars: nobody is to notice tiles, requests or levels. The view closed in from 12° to 0.5° at the pole
of the Galaxy and to 0.02° towards its centre in 2.5 s, in SwiftShader on an ARM runner, with Gaia's archive as it is on the network. The
slow line has 300 ms to the server and 1.5 MB/s. Times are from the moment when the view stands, ms; before it they are negative.

| | Before | Now |
| --- | ---: | ---: |
| The last page of the archive has come: centre, fast line | 162 | 18 |
| … centre, slow line | 5800 | 1245 |
| … pole, slow line | 4784 | 759 |
| The first stars of the archive show: pole, fast line | 397 | −859 |
| The fifth level is out: centre, fast line | 1015 | −465 |
| The most that a level comes out in one frame of the way in | 0.20 | 0.11 |
| Requests that were broken off, in all four runs, each in, out and in again | 48 | 2 |

- **The parts of one file were asked for one after another.** The nine columns of a page lie in one file. Chrome may keep what it reads,
  and has one entry for the file in its cache: each request waits there until the one before it has its answer. Nine columns were nine
  ways to the server and back. Past the cache (`no-store`) they go at once: one page after 0.2 s and not 0.6 s, six after 0.7–0.8 s and not
  3.0–3.5 s. The page keeps the last fifty itself (`src/services/archive.ts`). They are read in 2 ms.
  Another address for each column, with a query, does the same, but ESA's CDN then fetches the file anew each time.
- **What the view needs in 1.2 s is asked for now** (`src/render/course.ts`), after all that it needs already.
- **On a narrow line the pages share its width.** With 1.3 MB/s and 60 ms, two pages that the view waited for came beside four that it had
  passed. Those are now broken off at once where it waits for others. The page that it closes in on is asked for before the rest of
  the view is narrow enough, and the connection is opened with the index. The last page that is needed came 1.36 s after the view stood
  at the pole and comes after 0.45 s; towards the centre 1.08 s and 0.81 s. The ways take 1.7 to 1.9 MB and not 3.3 to 4.1 MB.
- **A level takes over its light from the glow in 0.7 s,** and gives it back while the view opens. From 40° to 11° and back the sky is as
  bright as before within 0.32 % in each frame; `check:starlight` allows 1 %. For the way out the view is taken to open no further than it
  has already: one notch of the wheel is as fast as a long way, and dimmed stars that were to stay.
- **While the view opens, the pages of the archive go by the share of it that they still cover.** On a way in time alone, 120,000 stars
  stayed for the slowest frames, 1 to 1.6 s each in SwiftShader.
- *Tried and left out.* More than 18 requests at once: the first page comes no sooner, and later on a narrow line. A worker that
  stands ready for the pages: 27 ms and not 54 ms for one, but six pages take as long. A finer choice of the groups of stars: the
  choice takes 0.4–9 ms of frames of 60–90 ms.

On the Iris Xe at 1920 × 1080 the same ways in and out have a frame every 16.7 ms, before and now, with up to 180,000 stars in the
groups. A level changes by 0.08 of its light a frame on the way in, where it was up to 1.00. Frames back to back, ms:

| | Our files | With the archive | Stars in the groups |
| --- | ---: | ---: | ---: |
| 1° at the pole of the Galaxy | 6.9 | 7.6 | 106,000 |
| 0.03° towards its centre | 7.6 | 8.6 | 143,000 |

## What goes its own way, 2027-01-02

The space station crosses a pixel in a fraction of a second where a star takes half a minute. Since it came, every frame of every
view of the sky was drawn for it at each refresh, and all the names were written anew, as soon as it was over the horizon: also when
the view was turned away, and by day, when it is not seen. Now a frame, and a name, are asked for only by what the picture shows
([who may wake the picture](architecture.md#who-may-wake-the-picture)).

`pnpm check:awake --build=../base`, on an ARM runner in SwiftShader at 1280 × 720, in a second of 60 refreshes. Each cell: before the
station (`70e658a`) → with it (`d4f5e44`) → now.

| Where the station is | Frames | All names written | Its own name | Main thread, ms |
| --- | ---: | ---: | ---: | ---: |
| Night, under the horizon | 30 → 30 → 30 | 2 → 2 → 2 | 0 | 12 → 15 → 13 |
| Night, up but not in the picture | 30 → 60 → 30 | 2 → 60 → 2 | 0 | 11 → 51 → 12 |
| Night, in a picture of 60° | 30 → 60 → 30 | 2 → 60 → 2 | 30 | 11 → 52 → 17 |
| Night, in a picture of 15° | 30 → 60 → 60 | 2 → 60 → 5 | 60 | 12 → 57 → 32 |
| Night, the view goes with it | – → 60 → 30 | – → 60 → 30 | 0 | – → 54 → 26 |
| Day, under the horizon | 4 → 4 → 4 | 1 → 1 → 1 | 0 | 3 → 7 → 3 |
| Day, up but not in the picture | 4 → 60 → 5 | 1 → 60 → 2 | 0 | 3 → 47 → 6 |
| Day, in the picture and too faint to see | 4 → 60 → 4 | 2 → 60 → 1 | 0 | 8 → 39 → 3 |

- **Frames and names are counts** and come out alike on any machine; the check holds them. The times are of one run and are held to
  nothing: two equal rows differ by up to 5 ms.
- **Every refresh is drawn for what goes by more than a pixel in 1/30 s.** The station does at 15°. At 60° it takes the 30 frames a second
  that the twinkling of the stars has anyway.
- **A name that moves has a small canvas of its own,** which the browser shifts. The others are written when they change.
- *Not measured*: a real GPU, and what the battery of a phone gains.

## Order of work this suggests

1. Findings 1, 8, 2, 7 and 12, which are exact and shown (done). Then 10 and 13, where equality has to be shown first.
2. A run on real phones, before anything else is done for them.
3. Findings 3 to 6 one at a time, each with its error limit written down before the change.
4. `check:alloc` back under its ceilings (done, see [Allocation](#allocation)).

A change is accepted when `bench:parts` shows its gain, and `--picture` shows equal pixels or the physical checks
(`check:physics`, `check:field`, `check:halo`, `check:white`, `check:observer`) pass with their present tolerances.
