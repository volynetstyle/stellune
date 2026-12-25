# Accepted regressions

What got worse on purpose, by how much and for what. An entry is added in the commit that makes it worse, or with the
measurement that shows it. Nothing is removed: when a cost is won back, its row says by which commit.

- **A changed picture** is not recorded here. The commit names the frames in a `Changes-sky` trailer and says why, and
  CI rejects any other difference (`pnpm check:invariants --base`).
- **A cost in time** counts when a pass or a frame is more than 3 % slower (`pnpm bench:ab`, on a real GPU; CI measures
  no speed). A cost that was not measured is entered as *not measured*, not left out.
- **A cost in structure** is a frame that asks the GPU for more, or an app that keeps more there. CI rejects it
  (`pnpm check:envelope`) until the new number stands in [envelope.json](envelope.json) and its reason here.
- A row needs its evidence: a commit, a record in this folder or a command. Without it the change waits.

Times are GPU medians on an Intel Iris Xe at 1920 × 1080 unless they say otherwise. No phone has been measured.

| Since | What is worse | By how much | For what | Evidence | Now |
| --- | --- | --- | --- | --- | --- |
| 2026-12-13, `b3066f4` | Points pass, wide night | 2.5–3 times: 0.8–1.3 → 2.0–4.0 ms | The flux of a star does not depend on its place on the pixel grid: spread 0.98 → 0.05 % | The commit; `check:stars` | Partly won back by `1fc5f3a`, at equal pictures: 3.10 → 2.53 ms. The rest stands |
| 2026-12-16, `6b9cfd8` | Frame with a planet that fills part of the view | Venus at 0.2° +40 % (1.62 → 2.27 ms), Jupiter at 0.05° +41 % (2.71 → 3.81 ms) | One kernel for a disc of any size, exact over its edge and wings | [M10](m10.md#frame-time); `check:observer`, `check:field` | Stands. 0.3 ms of the points pass won back by `762b7dc` |
| 2026-12-16, `6b9cfd8` | GPU memory | +8.4 MB of 155.7 | Sources are projected once while the view stands | [M10](m10.md#memory-and-allocation) | Stands |
| 2026-12-16, `ba3c700` | Points pass at a star opened into a disc | 13–21 ms at 800 px across, 44–47 ms over the whole view | A star has a surface at all; under 1 ms in other views | The commit | Stands: over the 16.7 ms of a 60 Hz display |
| 2026-12-16, `8b50557` | Pictures a second while dragging, 780 × 1688 at 3 pixels | Night 50 → 15, day 58 → 22 | The sky stays sharp in motion | The commit | Stands. The scene pass has become faster since ([scene cost](scene-cost.md)); this was not measured again |
| 2026-12-17, `f8d8b94` | Frame of a magnified view | +23 %, about 5.2 → 6.5 ms | The eye adapts to the light on its retina | [Validation](validation.md) | Partly won back for still views by `b0fc76c` |
| 2026-12-18, `91151fb` | Frame with the Moon at 0.6° | +11 %, 1.1 ms | Every place of a magnified view has a white of its own | [Validation](validation.md) | Stands |
| 2026-12-19, `b0fc76c` | Frame that draws a magnified scene, on the monitor | Up to +0.25 ms, and 5.0 MiB | Still views at phone size take 2.8 ms less at the Moon and 1.5 less at Jupiter | [Frame cost](frame-cost.md#7-the-meter) | Stands |
| 2026-12-19, `2218301` | JS heap of a turning view | 5.9 → 10.8 KB a frame, over the ceiling of 7.0 | No sky is made behind the ground | `check:alloc` in CI | Won back on the branch of M11 by the change of `896a32d` |
| Between `e28ea44` and `35b4aed` | Points pass at Jupiter, 0.05° | 2.4 → 3.1 ms; at phone size 8.3 → 11.0, and the turning frame 15.7 → 18.4 ms | Not established. `bbf93f5` draws the detail of planets again, which may be all or part of it | [e28ea44](baseline/e28ea44.json) and [dce7213](baseline/dce7213.json), two runs; M11 itself changes nothing here | Open: to be traced to its commit |
| 2026-12-20, M11 | GPU memory while a place is prepared; none once it is taken | Peak 17.3 → 49.8 MiB above what the app keeps | The tables of a place are made beside those in use, so that no failure leaves a mixture of two | `check:faults tables`, `check:envelope` | Stands |
| 2026-12-20, M11 | Change of place; arrival of a star tile | *Not measured*: GPU error scopes around the new tables; SHA-256 of every tile | A place or a tile is taken whole and right, or not at all | `check:faults`, `tests/objects.test.ts` | Still not measured: the baseline of `dce7213` times frames, not these two. Frames are not slower ([M11](m11.md#time)) |
| 2026-12-21, `physics/eclipse-geometry` | GPU memory | +8 256 bytes, a storage buffer | The Earth's shadow on the lunar disc: its geometry on the Moon's axes and S_b in 128 × 16 values. Written only during an eclipse; no other frame writes more | `check:envelope` | Stands |
| 2026-12-21, `24e2cd3` | Scene pass with the Moon in the Earth's shadow, 0.6° | +4.5 %, 5.46 → 5.70 ms; frame +4–5 %. The full Moon is not slower (5.67 → 5.59 ms) | The disc reads the shadow per pixel (`moon.eclipseShadow`), only under `FLAG_ECLIPSE` | `pnpm bench:ab` against `39204d5`, scenes `Moon eclipsed 0.6°` and `Moon full 0.6°`, 4 triplets | Stands |
| 2026-12-23, `physics/moon-surface` | GPU memory without the Moon in view | +2 254 bytes: 2 256 in the Moon's storage buffer, 2 less in its empty texture. With the Moon's map loaded 5.6 MB less, r16float instead of rgba8 | The law of reflection of the lunar surface, tabulated per phase | `check:envelope` | Stands |
| 2026-12-23, `physics/moon-surface` | Scene pass with the Moon in view | *Not measured*: one or, on the limb and the terminator, four more reads of a table per lunar pixel | The disc is shaded by the measured law of its surface | None on a real GPU | To be measured with `pnpm bench:ab` |
| 2026-12-23, `physics/moon-surface` | Download of the Moon's map; its disc's integral on the CPU | 0.44 → 1.16 MB; 0.5 → 0.97 ms in Node, at most once a minute of sky time | The pattern is off by 0.038 mag RMS against DSCOVR EPIC, not 0.112 | `lab/moon-surface` on the branch of that name, 22fffa0 | Stands |
| 2026-12-23, `data/landscapes-daylight` | GPU memory with Spaichingen, chosen by name | 32.0 MiB for its texture, 2.7 more than Grand-Barachois. The other three take 24.0, and Rogland 24.0 instead of 26.7 | Spruces that stand to 41° over the camera | `check:landscape`, whose ceiling of 32 MiB has not moved | Stands |
| 2026-12-23, `data/landscapes-daylight` | Download | 15.2 MB for the four new landscapes, only if chosen by name or saved. An installed app reads Rogland and Grand-Barachois once more, 7.6 MB instead of 9.3 | Places to choose from; land that does not hide the lowest sky | `offline.json` of the build | Stands |
| 2026-12-23, `data/landscapes-daylight` | Skylines of photographs | Up to 17.5° lower than the hills of the place | The sky down to the horizon, before a likeness of a region that is not the observer's place | [level.mts](../tools/landscape/level.mts), `tests/landscape-level.test.ts` | Stands |
| 2026-12-23, `data/landscapes-daylight` | Scene pass before the new landscapes | *Not measured* on a real GPU. On SwiftShader within 3 % of Rogland but for one run of sixteen, before the land was lowered | One texture read per pixel, as before | None on a real GPU | To be measured with `pnpm bench:ab` |
| 2026-12-23, `data/landscapes-daylight` | Sky map of a wide night when the sky changes | Two more tiles in twelve frames: 1312 → 1312.167 workgroups and 6029.333 → 6030 bytes written per frame | The land is lower, so sky that it hid is in view | `check:envelope` | Stands |
| 2026-12-25, `render/bent-sunlight` | GPU memory | +0.5 MiB: a table of 256 × 64 × 16 bands in half floats | Sunlight and moonlight are bent on their way into the air: the zenith of twilight was 7 to 11% too dark, the horizon up to 20% | `check:envelope` | Stands |
| 2026-12-25, `render/bent-sunlight` | Change of place | +@TIME@ ms on the CPU, in the worker (Node on a CI runner; the refraction table takes 16) | The same | `tests/sunlight.test.ts` prints it | Stands |
| 2026-12-25, `render/bent-sunlight` | Sky map and scattering tables on the GPU | *Not measured*: as many reads of a table as before, from another texture | The same | None on a real GPU | To be measured with `pnpm bench:ab` |
