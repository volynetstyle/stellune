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
