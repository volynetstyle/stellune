# Performance suite

`lighting.spec.ts` records median/p95 frame intervals and the browser/GPU identity.
It checks that a paused, fixed view keeps rendering frames without repeating sky
draws, disc photometry integrations or texture projections. Timing has no fixed
hardware budget: vsync and emulation do not imply real mobile hardware.

Run `pnpm exec playwright test tests/perf --project=desktop-chromium` with the
repository Playwright browser path configured. Measurements are attached as JSON.
