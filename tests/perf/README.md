# Performance suite

`lighting.spec.ts` records median/p95 frame intervals and the browser/GPU identity.
It checks that a paused, fixed view keeps rendering frames without repeating sky
draws, disc photometry integrations or texture projections. Timing has no fixed
hardware budget: vsync and emulation do not imply real mobile hardware.

Run `pnpm exec playwright test tests/perf --project=desktop-chromium` with the
repository Playwright browser path configured. Measurements are attached as JSON.

## Production startup

Build first, then run the dedicated preview configuration:

```sh
pnpm build
pnpm exec playwright test --config playwright.startup.config.ts tests/perf/startup.spec.ts
```

On Windows, use `pnpm.cmd` if PowerShell blocks the npm script shim.
`STELLUNE_CHROMIUM_PATH` can select an existing Chromium executable; normally
use the browser version installed for the repository's Playwright version.

The first navigation uses a fresh browser context. The second navigation reuses
its HTTP/service-worker caches and driver shader cache. This is a local preview
measurement without network throttling. Trace capture is enabled; timings include
its overhead. The test reports resources, stage marks and the polling observation
of `data-scene-ready`. It verifies shader readiness precedes the first sky and
that secondary-layer, constellation-catalog and lunar texture requests start later.

`first-correct-sky` is recorded after the core render passes are submitted. It is
not a GPU fence or a browser presentation timestamp. `stellune:interactive` is
recorded in the following animation callback; `stellune:enhanced` means secondary
layers have been constructed, rather than every optional texture has finished.
`stellune:navigation-to-first-sky` measures from navigation time zero.

The checked-in `startup-baseline.json` and `startup-after.json` are single samples
on Chromium 153 with Intel Iris Xe, at 1440x900 and DPR 1, not statistical budgets:

| Measurement | Baseline | After |
| --- | ---: | ---: |
| Cold first sky observed by test | 1448 ms | 1310 ms |
| Warm first sky observed by test | 809 ms | 673 ms |
| Cold first-correct-sky mark | unavailable | 1079 ms |
| Warm first-correct-sky mark | unavailable | 551 ms |

The baseline did not have the exact mark, so compare only the polling observations
across builds. Repeated runs and throttled network measurements are needed to
evaluate the gain on other devices. Baked stellar spectra add approximately 114 KB
gzip to critical resources; they trade transfer size for removing per-star spectral
integration. The 401-row CIE table is now replaced at runtime by its 12 baked rows.

`pnpm startup:data` regenerates the checked-in sky and packed stellar photometry.
Production builds run it automatically. Stellar records contain a Float32 B-V key,
three RGB components and twelve spectral components. Tests compare every catalog
colour with the original calculation after Float32 conversion. Proper motion,
atmospheric transmission and observation-dependent radiance remain runtime work.

The startup configuration also supports the production smoke, lighting and frame
timing tests. Spectral reference tests that dynamically import `/src` and
`/node_modules` require the regular development-server configuration.

## Resize and GPU diagnostics

`resize.spec.ts` checks unchanged observer notifications, changes coalesced within
a frame, continuous resize across frames and width-only PSF reuse. Camera geometry
follows CSS immediately; GPU buffers follow the latest size at most once per 100 ms.
The last buffer is temporarily scaled by CSS between allocations. Initial allocation
is immediate. No extra timeout or animation callback survives scene disposal.

Open `/?lab=sky` to inspect `window.__stelluneLab.performance()`. It returns buffer,
PSF and atmosphere counters, first-frame CPU phase durations and program names
created during that frame. CPU timings cover command submission and driver stalls,
not GPU execution or browser presentation.

Enable GPU timings with `window.__stelluneLab.setGpuTiming(true)`, interact with the
scene, then inspect `performance().gpu`. Disable with `setGpuTiming(false)`.
Each toggle clears the measurement epoch. Support is `null` until first enabled.
Queries use `EXT_disjoint_timer_query_webgl2`; unavailable results are polled in later
frames, disjoint results discarded, and at most 96 queries can be pending. No GPU
readback or query allocation occurs while disabled. The lifetime mean and count
are separate from median/P95 over the latest 120 samples **per pass**. Repeated
planetary spectral reductions may submit multiple queries per integration; sums of
pass medians are not a measured whole-frame GPU time.

`gpu.spec.ts` records planetary photometry/reductions, atmosphere, sky projection,
meter, scene, perception and overlay timings when supported, plus first-frame CPU
diagnostics. The test also passes on devices without the extension.

## 60-second production stability recording

Build first. On Windows:

```powershell
pnpm.cmd build
$env:STELLUNE_STABILITY = '1'
pnpm.cmd exec playwright test --config playwright.startup.config.ts tests/perf/stability.spec.ts
```

The test is opt-in and Chromium-only. It captures Chrome Performance events from
navigation, settles a paused daytime preset, then measures rAF intervals for 60
seconds. CDP heap/DOM counters are sampled about once per second. The full trace
therefore includes startup/settling and can exceed 60 seconds. It attaches
`stability-performance.json` and a gzip-compressed `stability-trace.json.gz` that can
be loaded into Chrome's Performance panel. Playwright's separate `trace.zip` is a
test trace, not a Chrome Performance recording.

Run again with `$env:STELLUNE_GPU_TIMING = '1'` to enable timer queries during the
stationary measurement. Keep this separate from the run without GPU instrumentation.
Both runs still include Chrome and Playwright tracing overhead. Frame pacing has
no universal hardware budget. No forced GC is used; fluctuating heap samples do
not prove either a leak or its absence. The test checks that sky, atmospheric LUTs,
planetary integrations, projections, buffers and PSF stay cached while paused.

Renderer benchmarks use `performancePreset()` to verify the scene's actual UTC
snapshot and zero time scale. UI integration tests keep the fixture's DOM assertions.
See `docs/performance-2026-10-11.md` for measurements and limitations from the local run.
