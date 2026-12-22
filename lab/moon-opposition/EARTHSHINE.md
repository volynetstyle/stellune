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
