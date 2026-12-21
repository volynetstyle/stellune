# M3 pre-registration: an independent witness of the Moon's opposition effect

Written 2026-12-22, before any Clementine pixel was decompressed or calibrated. The only input read so far is the
EDR volumes' image indexes: per-frame geometry and file names (`inputs/clementine_low_phase.csv`, 0b94869).
Amendments go in a dated section at the end, marked as before or after the first result.

## Why

The spatial-colour bracket (`lab/moon-spatial-colour`, frozen at 7e01b60) left one number open: the p95 Δu′v′
of 1′ patches at g = 5°. It is 0.0041–0.0043 with Sato's per-pixel B_S0 and h_S, and 0.0019 with their disc
means. No WAC product can witness per-pixel opposition behaviour. Clementine UVVIS is another instrument, from
another year, with another calibration chain, and it observed at true opposition.

Two questions, as two separate statistical problems:

1. **Global: k_Moon(α → 0).** The form and amplitude of the opposition surge, in 415 and 750 nm separately.
   Stellune holds ROLO at 1.55° and has no surge below it (`src/physics/moon.ts`).
2. **Local: is there a per-spot chromatic opposition effect,** of the size and pattern that the per-pixel
   B_S0 and h_S predict?

Nothing here changes the bracket's result. The verdict of question 2 does one of two things:
- it gives the per-pixel parameters a witness;
- or it drops them as an unproven degree of freedom, in favour of the disc means, which are the simpler model.

## Data and pipeline (frozen)

Data and frames:
- **Data:** Clementine EDR, PDS `clem1-l_e_y-a_b_u_h_l_n-2-edr-v1.0` (88 volumes). The data are NASA's and public.
- **Frames:** UVVIS, target MOON, centre phase below 6°, from the catalogue. Filters **A (415 nm)** and
  **B (750 nm)** only; the other filters are outside the visible and outside this question.

The pipeline runs in CI with USGS ISIS, in two stages:

- **Stage G (geometry, no DN):**
  - `clem2isis`, `spiceinit` (Clementine kernels from the ISIS data area);
  - `phocube` for per-pixel latitude, longitude, incidence, emission and phase on the sphere;
  - binned to blocks of 8 × 8 pixels (about 1.1 km; within a block, phase varies by about 0.1°).

  Its output is a table of blocks with geometry and no values. **The predictions below are computed from that
  table and committed before stage C runs.**
- **Stage C (calibration):** `clemuvviscal` to I/F, then the same 8 × 8 blocks (their mean I/F).
- **Pipeline development** (ISIS options, kernels, formats) uses only frames outside the witness set: centre
  phase above 20°.

**Excluded pixels:**
- ISIS special pixels;
- DN 0 or 255 (saturated) in the raw frame;
- pixels within 10 pixels of a frame edge.

A block counts only if at least 48 of its 64 pixels remain.

**Admissible geometry for every block:** incidence and emission below 15° (nadir viewing near opposition
already gives this; the bound keeps out oblique frames). On the shadow point: at 450–600 km altitude the
spacecraft casts no umbra on the surface, so α = 0 needs no special treatment. A block's α is its own phase
angle, not the frame's.

**Cells:** 1° × 1° in latitude and longitude, on the parameter maps' pixels (centres on half-integer degrees, as
established in `lab/moon-spatial-colour`). A block belongs to the cell its centre falls in.

**Phase bins:** low, α < 1°; reference, 4° ≤ α < 6°. A cell enters the local test only if, **in each of the two
bands and each of the two bins**, it holds at least 50 blocks from at least 2 frames.

## The model's predictions (frozen before stage C)

For every block, Hapke's r_H is evaluated at the block's i, e and α. This uses the model established in
`lab/moon-spatial-colour`: the backward lobe (A′), K = 1, θ̄ = 23.657°, and each of the three multiple-scattering
forms. The parameters are the 1° map pixel of the block's cell, without interpolation.

The predictions are frozen **in Clementine's bands**:
- **415 nm:** Sato's 415 nm parameters.
- **750 nm:** Sato's 689 nm parameters, held. This is the same hold beyond the last band that the spatial-colour
  experiment used. Nothing is fitted, and no conversion from 689 to 750 nm is made after the data are seen.
  Comparing with the earlier 415/689 numbers only links back to that experiment; it is not an observable of M3.

Two variants:
- **pixelwise:** every parameter per cell;
- **disc mean:** B_S0 and h_S replaced, per band, by their mean over the cells used. w, b and c stay per cell.

Stellune's current law is the third prediction, for the global test only: ROLO 311g's disc phase function for the
band, held below 1.55°, times the Lommel–Seeliger ratio μ0/(μ0 + μ) at the block's geometry.

## Test 1: global surge (frozen)

For every cell with blocks in both [0.25°, 0.75°) and [1.5°, 2.0°) (the same minimums: 50 blocks, 2 frames):

  S_x(band) = ln [ I/F(α ∈ [0.25°, 0.75°)) / I/F(α ∈ [1.5°, 2.0°)) ],

where each I/F is the cell's median over its blocks in that bin. The ratio is within one cell, so albedo and
calibration cancel. The same is formed from each prediction, over the same blocks.

Reported per band:
- the median of S_x over cells, with a 95 % bootstrap interval (resampling cells, 2000 draws);
- the predictions' medians;
- the curve: the median over cells of ln[I/F(α) / I/F(α ∈ [4°, 6°))] in α bins of 0.25° from 0 to 4°, observed
  and predicted.

**Decision for Stellune.** Stellune lacks the surge in a band if the observed median S exceeds Stellune's
prediction by more than 0.02 **and** the 95 % interval excludes Stellune's prediction. The size of the missing
surge is then the next step's input (k_Moon), not this experiment's fit.

## Test 2: local chromatic opposition gain (frozen)

For every admissible cell:

  C_x = ln { [I/F_415(α < 1°) / I/F_415(4°–6°)] / [I/F_750(α < 1°) / I/F_750(4°–6°)] },

with each I/F the cell's median over blocks in the bin. Grey surge, albedo and every per-band multiplicative
calibration cancel. C_x^pix and C_x^disc are formed from the predictions over the same blocks.

The global level is not tested here, so a global mismatch cannot pass as spatial colour:
- **Means.** Observed and predicted C are each centred by their mean, computed on the other half of the cells.
  The halves are split by the parity of the cell's longitude index, and each half is centred with the other
  half's mean.
- **Residuals:** R_pix = mean (C′_obs − C′_pix)², and R_disc likewise.
- **Improvement:** Δ = 1 − R_pix / R_disc.
- **Noise:** the variance of C_x under resampling of frames within each cell (bootstrap, 500 draws), averaged over
  cells (N).
- **Brighter and darker halves:** cells split at the median of Sato's 566 nm w over the cells used. w is global,
  so far-side cells are classified too.

**Per-pixel B_S0 and h_S get a witness only if all of the following hold, under each of the three M forms:**
1. at least 30 admissible cells;
2. Δ ≥ 0.25 over all cells;
3. Δ > 0 in the darker half and in the brighter half separately;
4. with the 10 % of cells of largest |C^pix − C^disc| removed, Δ ≥ 0.10;
5. R_disc − N > 0: there is spatial signal beyond the noise for the pixelwise model to explain.

**Otherwise the disc means are chosen.** If condition 1 or 5 fails, the verdict reads "not witnessed (too few
cells / no signal above noise)". If any other condition fails, it reads "pixelwise not supported". Either way the
simpler model stands.

Also reported, without deciding: the spatial standard deviations of C_obs, C_pix and C_disc; the regression
slope of C′_obs on C′_pix; and the observed mean of C, the chromatic surge's global level, against each
prediction's.

## After the verdict

The verdict goes back to the bracket's one open number:
- **If the disc means are chosen,** that number is 0.0019, and the Moon's spatial colour closes with Y_LRO · ρ_ROLO.
- **If the pixelwise model is witnessed,** spatial colour is needed at 1′ near full Moon, and the next step is the
  smallest correction, pre-registered separately.

Test 1's result is the input to Stellune's k_Moon(α < 1.55°). Then `moon.jpg`'s luminance pattern, as its own
milestone.

## Amendment before stage G (2026-12-22, before any witness pixel)

The pipeline was developed on two frames at about 40° phase, outside the witness set (CL_0030: LUB1899F and
LUA1903F; runs 50911412316 and 50912373153). No witness frame has been downloaded. Everything below was decided
from that development work and from the committed index.

1. **The short-exposure series only.** Clementine imaged each low-phase pointing twice, 0.1 s apart:
   - a short exposure, offset mode 2: 8.4 ms in A, 3.4 ms in B;
   - a long exposure, offset mode 6: 22.5 ms in A, 8.3 ms in B.

   The index's MAXIMUM column is a quality flag, read here only as one; no DN was read. It shows a pixel at 255 in
   551 of 856 long A frames and 486 of 853 long B frames, against 2 of 857 and 1 of 855 short ones.

   Excluding saturated pixels, as frozen above, would censor the brightest pixels. Near opposition those are the
   lowest-phase ones, so the surge would be biased low, and differently in each band.

   A long frame has the same pointing as its short partner, so it adds no independent coverage. Counting it would
   double a cell's frame count.

   So only frames with OFFSET_MODE_ID = 2 are used: 857 in A and 855 in B. In the three short frames that have a
   DN of 255, the frozen pixel rule applies.
2. **SPICE and shape.**
   - `spiceinit shape=ellipsoid` gives the Moon's IAU sphere of 1737.4 km, which is "on the sphere" as written
     above. Kilometre-scale slopes are not modelled.
   - Kernels come from the ISIS data area only (`web=false`). Each frame's kernel set is recorded. The development
     run showed that without the base `dems` kernel database, local `spiceinit` fails and falls back to the USGS
     web service, so that database (not the DEMs) is fetched.
3. **Blocks.**
   - A frame is 288 lines × 384 samples. The 10-pixel margin leaves lines 10–277 and samples 10–373 (0-based).
   - Blocks start at (10, 10), giving 33 × 45 blocks. The last 4 lines and 4 samples inside the margin are unused.
   - A block's geometry is the mean over its pixels with valid geometry, with longitude unwrapped about the frame.
     Its α is that mean phase.
   - Blocks with α ≥ 6° are dropped at stage G; no bin uses them. Within a nadir frame, phase spans about 4.7°.
   - A block's cell comes from its mean latitude and longitude: parameter-map row 69 − ⌊lat⌋, column ⌊lon⌋ mod 360.
   - Admissibility (i and e below 15°, at least 48 pixels) applies to block means. At stage G the pixel count is
     the count of pixels with valid geometry; at stage C the DN exclusions also count.
4. **How the predictions are frozen.** There are about a million blocks, too many to commit per-block predictions
   to git. Committed before stage C:
   - `predict.py`;
   - the per-cell predicted values the tests use, from all blocks admissible on geometry: S_x and the curve for
     each prediction in test 1's cells, and C_x for each prediction in test 2's cells;
   - the disc means;
   - the SHA-256 of the per-block table (geometry and predictions).

   Stage C first checks that hash. It then forms the predictions "over the same blocks" with the same code, on the
   blocks that survive the DN exclusions.
5. **Cells for the disc means.** For each test and band, the mean is over the cells admissible on geometry:
   - test 1: both of its bins;
   - test 2: both bins in both bands.

   These are frozen with the predictions. Stage C can only remove cells; the disc means stay as frozen.
6. **Stellune's law, exactly.** It is moon.ts's `lunarReflectance` for the band:
   - ROLO 311g's ln A at max(α, 1.55°), linear between the ROLO filters, at 415 and 750 nm;
   - below 1.55°, held by the disc Lommel–Seeliger curve, L(α)/L(1.55°);
   - Φ is the frame's sub-solar longitude from the index, clamped to ±97° as moon.ts does. Libration terms are 0.

   This is multiplied by μ0/(μ0 + μ) at the block's geometry. ROLO's level and its SI scale cancel in a
   within-cell ratio.
7. **Minimums for the curve (reported only).** In each 0.25° α bin, a cell counts if it has at least 50 blocks
   from at least 2 frames both in that bin and in [4°, 6°), per band. A bin with no such cell is reported empty.
8. **Frame failures.** A frame that ISIS cannot process (download, SPICE coverage) is out, and its reason is
   recorded. If more than 5 % of a volume's frames fail, stage G stops for review.

## Amendment after stage G (2026-12-22: geometry only, before stage C; no I/F has been computed)

Stage G ran in run 50915352895 (ISIS 10.0.0, local kernels, ellipsoid).

1. **Three volumes are out.** The jobs for CL_0028, CL_0034 and CL_0040 kept failing on frame downloads with
   HTTP 404 and were cancelled. The cause is not established: a sample frame of CL_0028 answered 200 afterwards.
   - Per the user's decision, stage G stands on the 15 volumes that finished. This choice does not depend on any
     data value.
   - Those volumes held 306 of the 1712 short frames.
   - Used: 1406 frames (704 A, 702 B), 0 failed, 1,735,917 blocks admissible on geometry.
2. **The predictions are frozen:** `predict.py` and `out/predictions.json`.
   - SHA-256 of the per-block table (`out/m3_blocks.npz`, its arrays in key order): `c2958de82fe55e41dda605cf87eb0bade4a44f41664d87a8dc120a611df7eec2`.
   - The stage G outputs are `out/g/*.json` (committed: frames, kernels, failures) and `out/g/*.npz` (the run's
     artifacts). Stage C takes its frames from `out/g/*.json`.
   - Cells admissible on geometry: **test 1, 55 in each band; test 2, 15.**
   - Disc means:
     - test 2: B_S0 = 2.228 and h_S = 0.0649 at 415 nm, 1.743 and 0.0569 at 750 nm;
     - test 1: 2.267 and 0.0629 at 415 nm, 1.774 and 0.0566 at 750 nm.
   - Medians of the predicted S over the cells:

     | | 415 nm | 750 nm |
     |---|---|---|
     | Hapke, by form and variant | 0.088–0.092 | 0.087–0.089 |
     | Stellune | 0.018 | 0.017 |

     The predictions alone separate by 0.07. The decision threshold is 0.02.
3. **Test 2 cannot pass condition 1 as frozen.** On geometry alone, 15 cells meet the minimums; condition 1 needs 30.
   - The binding requirement is "at least 2 frames" in the α < 1° bin. Most cells see the opposition spot in one
     frame per band: 274 of 383 cells in A and 261 of 384 in B have one frame, the rest two.
   - As frozen, test 2's verdict would be "not witnessed (too few cells)", and the disc means would stand by default.
   - Counts under other rules, from geometry only, for the record:
     - 1 frame allowed: 101 cells;
     - 2° cells: 108;
     - low bin α < 1.5°: 67;
     - 20 blocks: 19.
   - No change is made here. A change, if any, is a separate amendment before stage C.

## Amendment before stage C (2026-12-22; no calibrated I/F has been computed)

**Test 2's original support was infeasible before any radiometric data were inspected:** 15 eligible cells against
the pre-registered minimum of 30 (amendment after stage G, item 3). The text of test 2 above stands as written,
and its 1° predictions remain in 02ca1d5.

1. **Test 2's spatial support changes from 1° to 2°.** This is decided before stage C and before any calibrated
   I/F is inspected.
   - Unchanged: the phase bins, the minimum blocks and frames, the frame bootstrap, the thresholds and the decision
     rule.
   - The change only matches the sampling geometry of the Clementine witness.
   - Of the alternatives counted after stage G, it is the only one that keeps both the phase bins and the
     two-frame minimum, which condition 5's frame bootstrap needs.
   - Test 1 is unchanged, at 1°.
2. **What test 2 now tests.** Not variation at 1′, nor at 1°. It tests whether the spatial variation that Sato's
   per-pixel parameters predict survives averaging to 2°, about 60 km.
   - Both frozen models pass through the same observation operator: each block keeps its own 1° pixel's
     parameters, and each cell takes medians over its 2° cell's blocks.
   - A positive result supports the per-pixel parameters at 2°; carrying that back to 1′ stays a separate
     assumption.
   - A negative result is a negative witness at 2°.
3. **Definitions.**
   - A cell is [2k, 2k + 2)° in latitude × [2m, 2m + 2)° in longitude: four of the maps' 1° pixels.
   - Disc means are over the map pixels of the admissible 2° cells.
   - A cell's 566 nm w, for the darker and brighter halves, is the mean of its four pixels.
   - The centring halves are split by the parity of m.
4. **Discrimination power: a new condition, decided by noise and predictions only, never by agreement with
   either model.**
   - From the frozen predictions: D = mean (C′_pix − C′_disc)² over the cells.
   - If the observation were the pixelwise prediction plus frame noise N, the expected improvement would be
     D/(D + N). So Δ ≥ 0.25 requires N ≤ 3D.
   - At 2°, D = 1.105–1.119 × 10⁻⁴ under the three M forms (r.m.s. 0.0105). On the 1° cells it was
     1.02–1.04 × 10⁻⁴, so averaging to 2° does not erase the separation.
   - The test can therefore discriminate if the frame scatter of C per cell is at most σ ≈ 0.018. Whether
     Clementine meets this is not known before stage C.
   - **Rule:** at stage C, N (as frozen: frame bootstrap, averaged over cells) is computed first. If N > 3D for an
     M form, test 2's verdict under that form is "does not distinguish (frame noise above the predicted
     separation)". It has no winner, and the disc means are kept only as the simpler model. Otherwise conditions
     1–5 decide, as frozen.
5. **Frozen again:** `predict.py`, `out/predictions.json` (108 test-2 cells; test 1 unchanged at 55 per band).
   The per-block table's SHA-256 is now `c79855bd383832bd6cccdfce090d0649e59e1e481171b5a5ff7d27f2f4d62863`.

## Amendment on N (2026-12-22, before any stage C output was downloaded or read)

Stage C was running in CI (run 50923750250) while this was written. None of its outputs, artifacts or logs with
I/F were opened. The defect was found on synthetic data built from the frozen predictions.

1. **Why the statistic changes.** The original noise estimator (frames resampled within each cell, C_x recomputed)
   is invalid. Resampling frames changes the phase distribution within each bin. On a steep opposition curve,
   this produces deterministic phase-sampling variance even when instrumental noise is zero.
   - With the pixelwise prediction as the observation and no noise at all, it gives N ≈ 5.4 × 10⁻³. That is 15
     times 3D (3.4 × 10⁻⁴).
   - So condition 5 and the power condition could never pass, whatever the truth. With pixelwise truth (Δ = 0.69)
     the verdict would still read "not witnessed".
   - The reason comes from geometry and synthetic data, not from Clementine photometry.
2. **The new N: residual frame variance.**
   - Per M form, the reference is the fixed midpoint of the two frozen models, C_ref = (C_pix + C_disc)/2, formed
     from the per-block I/F midpoint ½ (I/F_pix + I/F_disc).
   - In each of the 500 draws, frames are resampled within each cell and each (band, bin), as before. C_obs and
     C_ref are both formed on exactly the same resampled frames and blocks, hence the same phases.
   - N is the variance of C_obs − C_ref over the draws, averaged over cells. The phase-sampling term cancels to
     first order.
   - N measures, together: frame noise, calibration variation, unmodelled temporal or spatial variation, and a
     reference floor (about 0.9 × 10⁻⁴ on noiseless synthetic data, so it errs on the conservative side). It is
     called the **residual frame variance**, not calibration noise.
3. **The midpoint is fixed for good.** It is the equal-weight mean of the two frozen predictions, for each M form.
   It is not a fit: no other weights, and no choice of form after the data are seen. It enters only N, as a control
   variate for the known phase dependence. It never enters R_pix, R_disc or Δ.
4. **Fail-safe.** If the observations hold structure that neither model explains, N grows. That can lead to "does
   not distinguish" or "not witnessed", but not to a false choice of model.
5. **Unchanged:**
   - conditions 1–5 and the power condition N ≤ 3D, now with this N;
   - the verdict texts;
   - the seed (1994), the draws (2000 over cells for test 1, 500 over frames for test 2), and the bins.

   The original estimator is still computed and reported, deciding nothing.
6. **Synthetic check** (aniso2002, 108 cells, frame noise σ per frame and band):

   | Truth | σ | Verdict |
   |---|---|---|
   | pixelwise | 0.005 | "pixelwise witnessed" (Δ 0.67–0.69) |
   | disc means | 0.005 | "disc means stand" |
   | either | 0.01 | right choice, near the threshold |
   | either | 0.02 | "does not distinguish" |

7. **Indexing in the analysis (a separate matter: plumbing, not statistics).** In the frozen per-block table,
   `row` and `col` are the parameter map's pixel (`predict.table`), not the block's position in its frame.
   - `analyse.py` recovers each block's position from stage G's outputs through the same `table()`. It checks the
     frozen table block for block (frame, latitude, longitude, angles, map pixel) and the uniqueness of the join
     key.
   - The predictions and the frozen hash are unchanged.
8. **Test 2 is closed to changes until the verdict.** The only exception is an evident software failure, such as
   a broken file, and it will be recorded as such.
