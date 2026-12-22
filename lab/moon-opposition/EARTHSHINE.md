# Earthshine's opposition surge: compressing the extended source (pre-registration, 2026-12-22)

Written before candidates C1 and C2 were computed. Known already (EXTENDED.md): k = 1 fails (max 0.122, median
0.060), and C0 below fails (max 0.067, median 0.009).

## Target

K = ∫ L_E(ω) k(α_ω) dω / ∫ L_E(ω) dω over the Earth's disc seen from the Moon. k is as merged (B = 4.118,
h = 0.0598) and L_E is a uniform Lambert sphere lit by the Sun, as production's earthshine assumes. Clouds, oceans
and the lit limb of the atmosphere are outside this step.

Inputs a candidate may use: the Earth's phase p (0 = full Earth), its angular radius θ_E, and the observer's
offset o from the Earth's centre, all known from geometry.

## Candidates, in order; the first that passes is chosen

- **C0:** k(|c − o|), with c the lit part's centroid. Known to fail.
- **C1:** k(√(|c − o|² + σ²)), with σ² the lit part's second moment about c. The argument is exactly the r.m.s.
  phase angle. The moments of a Lambert lune are closed-form functions of p; nothing is fitted.
- **C2:** a table of K over (p, o_x, o_y) with o in units of θ_E, computed at d = 384,400 km and interpolated
  linearly. Sizes in order: 7×5×3, 13×9×5, 19×17×9 (o_y ≥ 0 by symmetry). The smallest passing size is chosen.

No other candidate, and no fitted coefficient.

## Test grid and gate

- p = 0–170° in 5° steps; d = 356,000, 384,400 and 407,000 km; observer offsets at radii 0, 0.25, 0.5, 0.75 and 1
  θ_E in 16 azimuths, starting at 7° so that they do not fall on the tables' nodes.
- **Pass: max |ln(K_candidate / K)| ≤ 0.01.** Median and p95 are reported.
- The reference integral must be converged: doubling its resolution changes ln K by at most 0.001 at every grid
  point. Otherwise it is refined before any candidate is judged.

If none passes, no production change is made and the failure is recorded.

## Result (2026-12-22, `earthshine.py`, `out/earthshine.json`): no candidate passes, so no production change

The reference is converged to 6e-6. The closed-form moments match quadrature to 1e-13.

| candidate | max | p50 | p95 | mean signed error |
|---|---:|---:|---:|---:|
| k = 1 (production) | 0.120 | 0.069 | 0.105 | −0.065 |
| C0, centroid | 0.067 | 0.010 | 0.036 | +0.013 |
| C1, centroid + second moment | 0.0142 | 0.0065 | 0.012 | −0.006 |
| C2, 7×5×3 | 0.0138 | 0.0047 | 0.009 | −0.002 |
| C2, 13×9×5 | 0.0102 | 0.0044 | 0.007 | 0.000 |
| C2, 19×17×9 | 0.0102 | 0.0042 | 0.007 | 0.000 |

- C2 stops improving with size, and its worst case is at the nearest Moon. The likely cause is that the table is
  built at one distance, while the Earth's angular size varies by about ±7 %. This was not tested separately.
- The gate is not moved for the 0.0102. Any further candidate needs its own pre-registration.

## Second pre-registration: moment and distance (2026-12-22, before F was computed)

The user declined C1's 1.42 % as an exception. One new coordinate is allowed: the Earth–Moon distance D.

- **Candidate:** ln K ≈ F(M, D), with M = √(|c − o|² + σ²) in Earth radii (C1's moment) and linear interpolation
  in both. No other input.
- **Nodes:** M uniform on [0.3, 2.1]; D uniform on [356,000, 407,000] km. Sizes in order (M × D): 9×3, 9×5, 17×5.
  The first that passes is chosen; nothing larger is tried.
- **Node values:** K is not a function of (M, D) by construction, since different phases share an M. The values
  therefore minimise the largest |F − ln K| on the training grid (a linear program). This is a fit to the frozen
  oracle, not to observations.
- **Training grid:** p = 0–170° by 10°; D at the five nodes; observer radii 0, 0.25, 0.5, 0.75 and 1 in 16
  azimuths from 0°.
- **Hold-out grid:** p = 5–165° by 10°; D midway between the five nodes; radii 0.125, 0.375, 0.625, 0.875 and 1 in
  16 azimuths from 7°.
- **Pass: max |F − ln K| ≤ 0.01 on both grids.** The oracle is the same, with its convergence limit of 0.001.

Recorded, deciding nothing:
- **The floor of any F(M, D):** on the training grid at each D, states are binned in M (width 0.01) and the
  half-range of ln K − ln k(θ_E M) within a bin is taken. If the largest one exceeds 0.01, no table in (M, D) can
  pass.
- **C2 without the distance change:** the 19×17×9 table's error on the first test grid at D = 384,400 km only. It
  tests whether distance caused C2's 1.02 %.

If F fails, distance does not explain the tail: no larger table, no production change.

## Result of the second pre-registration (2026-12-22)

`earthshine_md.py`, output in `out/earthshine_md.json`. Errors are |F − ln K|.

| size (M × D) | training max | hold-out max | hold-out p50 | hold-out p95 | passes |
|---|---:|---:|---:|---:|:---:|
| **9×3** | 0.71 % | 0.76 % | 0.29 % | 0.66 % | **yes** |
| 9×5 | 0.71 % | 0.93 % | 0.28 % | 0.68 % | yes |
| 17×5 | 0.68 % | 0.94 % | 0.31 % | 0.68 % | yes |

**Chosen: 9×3, 27 numbers** (the first size that passes).

- The floor of any F(M, D) is 0.67 % (D = 356,000 km, M ≈ 1.45, Earth phases 50, 100 and 170°). 9×3 is near it,
  so a larger table would not help.
- The 19×17×9 table has at most 0.09 % error at its own distance: distance did cause its 1.02 %.
- The node values are a minimax fit to the oracle, not to observations. The oracle's Earth is a uniform Lambert
  sphere without clouds or oceans; this 1 % is the compression error, not the accuracy of earthshine.
