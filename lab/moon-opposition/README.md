# M3: an independent witness of the Moon's opposition effect (Clementine UVVIS)

The design, frozen before any pixel was read, is in [PREREGISTRATION.md](PREREGISTRATION.md). It has four
amendments, each written before the data it could affect: before stage G, after stage G, before stage C, and
on N.

The witness is Clementine UVVIS (1994): raw EDRs from NASA PDS, calibrated with USGS ISIS 10.0.0 in CI, in filters
A (415 nm) and B (750 nm). There are two tests:
- **Test 1: the global surge, k_Moon(α → 0).** Does Stellune lack it?
- **Test 2: the local chromatic opposition gain.** Do Sato's per-pixel B_S0 and h_S (LROC WAC) predict its
  spatial pattern better than their disc means?

## Run

1. `clem_index.py` (CI job `clem-index`) builds `inputs/clementine_low_phase.csv` from the EDR indexes, with no
   pixels.
2. `stage_g.py` (job `stage-g`, run 50915352895) produces geometry only: 8 × 8-pixel blocks, in `out/g/`.
   - The short exposures only.
   - 15 volumes; CL_0028, CL_0034 and CL_0040 were dropped after HTTP 404s.
3. `predict.py` (local) writes `out/predictions.json`, committed before stage C:
   - Hapke with the WAC maps, pixelwise and with disc means, under three multiple-scattering forms;
   - Stellune's law;
   - the SHA-256 of the per-block table.
4. `stage_c.py` (job `stage-c`, run 50923750250) runs `clemuvviscal` to I/F and takes block means, in `out/c/`.
5. `analyse.py` (local) checks the hash, joins the blocks and applies the frozen tests. It writes
   `out/m3_result.json`.

Data: 1406 frames (704 A, 702 B), 1,735,916 surviving blocks. 87 pixels had DN 0 or 255. No frame failed.

## Result (2026-12-22)

### Test 1: Stellune lacks the opposition surge in both bands

S = ln[I/F(α 0.25–0.75°) / I/F(α 1.5–2.0°)], the median over 55 cells per band, with a 95 % bootstrap interval:

| | 415 nm | 750 nm |
|---|---|---|
| **observed** | **0.108** [0.091, 0.132] | **0.122** [0.105, 0.132] |
| Hapke (WAC maps), all forms and variants | 0.091–0.092 | 0.088–0.089 |
| Stellune (ROLO held below 1.55°) | 0.018 | 0.017 |
| missing in Stellune | **0.090** | **0.105** |

Under the frozen rule, both bands exceed Stellune by more than 0.02, and the interval excludes Stellune's value.
So Stellune lacks the surge below 1.55°: there it holds ROLO almost flat (Lommel–Seeliger), while the Moon keeps
brightening by about 10 % from α ≈ 1.75° to α ≈ 0.5°.

The curve: ln[I/F(α) / I/F(4–6°)], the median over cells. Rows below 1° rest on 1–22 cells.

| α (°) | 415 obs | 415 Hapke | 415 Stellune | 750 obs | 750 Hapke | 750 Stellune |
|---|---|---|---|---|---|---|
| 0.50–0.75 | 0.219 | 0.237 | 0.195 | 0.233 | 0.219 | 0.177 |
| 1.00–1.25 | 0.182 | 0.206 | 0.205 | 0.162 | 0.190 | 0.178 |
| 1.50–1.75 | 0.167 | 0.172 | 0.195 | 0.148 | 0.160 | 0.177 |
| 2.00–2.25 | 0.133 | 0.142 | 0.158 | 0.122 | 0.128 | 0.144 |
| 3.00–3.25 | 0.078 | 0.079 | 0.092 | 0.070 | 0.072 | 0.082 |

These are recorded, not decided. The size of the missing surge is the next step's input (k_Moon below 1.55°), not
a fit made here.

The WAC Hapke model is close in shape. At 750 nm, with the 689 nm parameters held, it falls below the observed S
(0.089 against [0.105, 0.132]).

### Test 2: the disc means stand

The verdict is the same under all three forms: **"not witnessed (too few cells / no signal above noise)"**, so the
disc means stand. The support is 108 cells of 2° (amendment before stage C).

| | iso1981 | iso2002 | aniso2002 |
|---|---|---|---|
| Δ = 1 − R_pix/R_disc (needs ≥ 0.25) | 0.019 | 0.017 | 0.026 |
| Δ in the darker / brighter half (both need > 0) | 0.14 / −0.13 | 0.13 / −0.13 | 0.13 / −0.12 |
| Δ without the 10 % most different cells (needs ≥ 0.10) | 0.084 | 0.081 | 0.087 |
| R_disc | 5.8e-4 | 5.8e-4 | 5.8e-4 |
| N, the residual frame variance | 4.9e-3 | 5.0e-3 | 5.0e-3 |
| 3D, the power limit | 3.3e-4 | 3.3e-4 | 3.4e-4 |

Every condition except the cell count fails. The label "no signal above noise" comes from condition 5
(R_disc < N).

Diagnostics, which decide nothing:
- **The outcome does not hinge on N.** With N set aside, conditions 2–4 still fail: the per-pixel maps explain
  2–3 % of the spatial residual, and the two halves disagree in sign.
- **N is larger than the observed spread of C across cells** (0.021 r.m.s., variance 4.4e-4). The phase mix of
  resampled frames does not cancel against the midpoint, because the observed phase curve differs from both
  models (see test 1). This is the fail-safe of the amendment on N: it can only push toward "not witnessed".
- **The mean chromatic surge**, C = ln of (415 gain / 750 gain), recorded only: 0.0214 observed; 0.0185–0.0190
  pixelwise, 0.0196–0.0201 disc means, 0.0204 Stellune.
- The spatial s.d. of the centred C is 0.021 observed, 0.018 pixelwise and 0.019 disc means. The slope of observed
  on pixelwise is 0.31.

## What follows (by the pre-registration)

- **The spatial-colour bracket closes.** Its one open number, the p95 at g = 5° for 1′ patches, takes the
  disc-mean value: 0.0019, under the 0.004 budget. Y_LRO · ρ_ROLO stands; see `lab/moon-spatial-colour/README.md`.
- **k_Moon below 1.55° is the next step.** Stellune needs an opposition surge there, of about 0.09–0.10 in S
  between 0.5° and 1.75°. It is to be built and checked against this witness as its own pre-registered step.
- **After that, `moon.jpg`'s luminance pattern.**
