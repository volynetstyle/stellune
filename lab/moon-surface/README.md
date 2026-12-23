# Moon surface v1: what replaces `moon.jpg`

[CONTRACT.md](CONTRACT.md) says what the asset is; [PREREGISTRATION.md](PREREGISTRATION.md) how it was chosen.

## Result (2026-12-23): M2, the WAC map with one law for the whole Moon

DSCOVR EPIC, ten dates in ten years, 2015–2026, phases 4.4–13.9°; about 700 patches of 1′ per date. Medians over the dates:

| | RMS, mag | p95, mag | worst date (RMS) | |
|---|---|---|---|---|
| M0 `moon.jpg`, Lommel–Seeliger | 0.112 | 0.211 | 0.119 | fails |
| M1 WAC map, Lommel–Seeliger | 0.066 | 0.126 | 0.071 | fails |
| **M2 WAC map, one Hapke law** | **0.038** | **0.076** | 0.051 (2020-03-09) | **passes, taken** |
| M3 maria and highlands apart | 0.025 | 0.050 | 0.031 | passes |
| M4 parameters per place | 0.026 | 0.049 | 0.029 | passes |
| *gate* | *0.050* | *0.100* | | |

![Residuals against EPIC](out/epic.png)

- **EPIC can judge:** its floor is 0.019 mag, under the 0.025 that was set. No date was rejected (correlations
  0.979–0.988). The three bands found the same roll of the camera to 0.04°, and all dates the same hand.
- **The map alone is not enough.** A good map with Lommel–Seeliger fails: at small phases the law makes the limb too
  bright. The law of the renderer changes together with the asset.
- **M2 is not free of a pattern.** Maria come out too dark and southern highlands too bright by up to about 0.1 mag, more so
  nearer to full moon: 0.051 at 4.4° of phase, over the gate by itself, and 0.031 at 13.9°. M3 removes most of
  it. By the rule, the simplest that passes is taken; M3 is the next step if this is ever seen.
- Per-place parameters (M4) gain nothing over two classes.
- Registered to M4 in place of M1, the verdict is the same to 0.001 mag.
- **Against WAC's own model (M4), agreement and not validation:** M2 is within 0.003, 0.025 and 0.031 mag RMS at 30°, 60° and
  90°; `moon.jpg` with Lommel–Seeliger is off by 0.111, 0.117 and 0.165.

What it does not show: nothing independent beyond 14° of phase; nothing beyond 70° of latitude; nothing finer than 1′.
An error common to all EPIC dates would not show in the floor.

## Files

`epic.py` (`fetch`, `synthetic`, the run), `out/epic.json`, `out/epic_maps.npz` (Δm per patch), `out/epic_files.json`
(sources with sha256; the images themselves are not kept here).
