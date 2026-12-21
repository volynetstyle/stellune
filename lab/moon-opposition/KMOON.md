# k_Moon below 1.55°: pre-registration (written 2026-12-22, before any candidate below was computed)

## What is known when this is written

M3 (`README.md`, fdf07b7) showed that Stellune lacks the opposition surge below 1.55°:
- S = ln[I/F(0.25–0.75°)/I/F(1.5–2.0°)], observed: 0.108 [0.091, 0.132] at 415 nm, 0.122 [0.105, 0.132] at
  750 nm;
- Stellune: 0.018 and 0.017.

Also known from M3, so declared here:
- the full Hapke model with the WAC disc-mean B_S0 and h_S gives 0.091 and 0.088, below the interval at 750 nm;
- the observed curve, ln[I/F(α)/I/F(4–6°)] in 0.25° bins.

Not computed yet, and computed only after this file is committed:
- ROLO's own function below 1.55°;
- any fitted amplitude;
- any comparison of either with the data.

## What changes in Stellune

Only the hold below 1.55° in `lunarReflectance` (`src/physics/moon.ts`). Today that hold is ROLO(1.55°) ×
L(α)/L(1.55°), where L is the disc Lommel–Seeliger curve. The change is one factor, k(α), applied to that hold:
- k(α) = 1 for α ≥ 1.55°, so it is continuous at 1.55° and nothing above changes;
- it is global, with no spatial term (M3: the disc means stand);
- it is grey unless the rule below calls for colour.

## The candidates, in order (fewest free parameters first)

1. **K0: ROLO 311g's own function, continued below 1.55°.** No free parameter. Inside 0 < α < 1.55°, ROLO's
   ln A(α) per filter is evaluated as published (the exp(−α/4.06°) term carries the surge), instead of being held
   at 1.55°. Then k(α) = A_ROLO(α)/A_ROLO(1.55°) ÷ [L(α)/L(1.55°)].

   ROLO's authors fitted α ≥ 1.55° only, so this is an extrapolation of a published function, not a fit.
2. **K1: the shadow-hiding shape with one amplitude.**
   - k(α) = [1 + B·b(α)] / [1 + B·b(1.55°)], with b(α) = 1/(1 + tan(α/2)/h).
   - h is fixed at Sato's disc mean over test 1's cells: 0.0629 at 415 nm, 0.0566 at 689 nm. A grey k uses their
     mean, 0.0598.
   - B ≥ 0 is the only estimated parameter: one value if grey, one per band if chromatic.

No other family is tried, and h is never fitted.

## Grey or chromatic (decided first, on the data, before any fit)

On test 1's cells present in both bands: the paired difference S_750 − S_415 per cell, with a 95 % bootstrap
interval (cells, 2000 draws, seed 1994).
- If the interval contains 0, k is grey.
- Otherwise k is chromatic. B is per band (415 nm, 750 nm), linear in λ between them across Stellune's bands, and
  held outside.

## The data and the statistic

M3's frozen blocks and stage C I/F, exactly as `analyse.py` joins them. Test 1's cells (55 per band) are used.
- A candidate's prediction per block is Stellune's block prediction (`pred_stellune`) × k(α_block).
- The statistic is the median over cells of S, per band, as in test 1.

## Fit and validation (K1 only; K0 has nothing to fit)

- **Split:** test 1's cells, by the parity of the cell's longitude index. Even is the fitting half, odd the
  validation half.
- **Fit:** B such that the candidate's median S over the even cells equals the observed one. Grey: the mean over
  the two bands of (predicted − observed) is zero. Chromatic: each band separately.
- **Validation:** on the odd cells, per band, |predicted − observed median S| ≤ 0.02, **and** the predicted value
  lies inside the odd cells' 95 % bootstrap interval.

## Selection (frozen)

1. **K0 passes** if, on all test 1 cells, both bands meet the validation criteria. If it passes, K0 is chosen and
   nothing is fitted.
2. **Otherwise K1:** fit on even cells, validate on odd cells.
   - If it passes, B is refitted on all cells with the same equation, and that value goes to production.
   - If it fails, no production change is made, and the failure is recorded.

Recorded, deciding nothing:
- the curve below 1.5° in 0.25° bins, observed against the chosen candidate;
- the candidate's k(0.5°) and k(0.25°);
- the effect on the full-Moon disc brightness at α = 0.5°, 1.0° and 1.5°.

## Then production

The chosen k(α) goes into `lunarReflectance` as one factor on the hold below 1.55°, with a test that pins:
- k(1.55°) = 1;
- the fitted value(s) at 0.5°.

The eclipse lab's numbers are colour numbers. A grey k cannot change them; a chromatic k is checked against the
eclipse comparison before merge.

## Result (2026-12-22, `kmoon.py`, `out/kmoon.json`)

1. **k is grey.** On the 50 cells present in both bands, the paired S_750 − S_415 has median −0.0015, with a
   95 % interval of [−0.008, 0.003], which contains 0.
2. **K0 (ROLO continued) fails.**

   | | predicted S | observed S | 95 % interval | |
   |---|---|---|---|---|
   | 415 nm | 0.111 | 0.108 | [0.091, 0.132] | passes |
   | 750 nm | 0.103 | 0.122 | [0.105, 0.132] | fails, just below |

3. **K1 is chosen.** It is grey, with h = 0.0598.
   - Fitted on the even cells (33 and 34): B = 4.33.
   - Validated on the odd cells (22 and 21), both passing:

     | | predicted | observed | 95 % interval |
     |---|---|---|---|
     | 415 nm | 0.116 | 0.112 | [0.093, 0.131] |
     | 750 nm | 0.115 | 0.114 | [0.104, 0.128] |

   - Refitted on all cells, the production value is **B = 4.118**, so:

     **k(α) = [1 + 4.118 b(α)] / [1 + 4.118 b(1.55°)], b(α) = 1/(1 + tan(α/2)/0.0598), for α < 1.55°.**

   - Values, which also give the full-Moon disc brightness factor:

     | α | k |
     |---|---|
     | 0.25° | 1.141 |
     | 0.5° | 1.110 |
     | 1.0° | 1.054 |
     | 1.5° | 1.005 |

Recorded, deciding nothing:
- **The curve relative to 4–6° lies above the observation.** With k, Stellune's ln[I/F(α)/I/F(4–6°)] is
  0.04–0.07 above Clementine's in the 0.5–1.5° bins. This does not come from k: at 1.25–1.5°, where k ≈ 1.01,
  Stellune today is already 0.033 above (0.206 against 0.173 at 415 nm; 0.184 against 0.159 at 750 nm).
- **The cause is above 1.55°.** ROLO's disc law, times the local Lommel–Seeliger ratio, brightens more from 5° to
  1.5° than Clementine's local I/F does. This step changes nothing above 1.55° and matches S, the surge between
  1.75° and 0.5°. The slope from 1.5° to 5° is a separate question: disc against local, or Clementine's
  calibration.
