# Is the Moon's colour separable in space?

Question, cases, budget and witnesses: [PREREGISTRATION.md](PREREGISTRATION.md), frozen before any pixel was read.
In short: Stellune renders ρ(x, λ) = k · Y_LRO(x) · ρ_ROLO(λ, g). LROC WAC, used only as each spot's spectral shape
relative to the disc mean, is the witness for whether that is accurate to Δu′v′ 0.004. ROLO is not fitted to WAC.

Run:
1. CI (`.github/workflows/lab.yml`, job `wac`) runs `reduce_wac.py`. It streams the 56 near-side MDRHAP and
   WAC_EMP tiles (6.55 GB) from NASA PDS and commits nothing itself. Its 0.5° grids are in `inputs/wac/`, with
   each tile's SHA-256 in `manifest.json`; they came from run 50905884393.
2. `sh lab/moon-spatial-colour/fetch.sh` fetches the Hapke parameter maps (12.7 MB, MD5 checked).
3. `lab/.venv/Scripts/python -I lab/moon-spatial-colour/spatial.py` writes `out/spatial.json`.

## Closed by M3 (2026-12-22)

The bracket's one open number was the p95 over 1′ patches at g = 5° with per-pixel B_S0 and h_S. The independent
witness (`lab/moon-opposition`, Clementine UVVIS at 415 and 750 nm, pre-registered) gave the verdict **"disc means
stand"**:
- on 108 cells of 2°, the per-pixel maps explain 2–3 % of the observed spatial pattern of the chromatic opposition
  gain, under every multiple-scattering form;
- they need 25 %, the halves disagree in sign, and the signal is not above the frame noise.

So the number is the disc-mean value, **0.0019**. Every decisional number is now under the 0.004 budget, and
**ρ(x, λ) = k · Y_LRO(x) · ρ_ROLO(λ, g) stands: the Moon's spatial colour is separable to the budget.**

The same witness shows that Stellune lacks the opposition surge below 1.55° (see `lab/moon-opposition/README.md`).
That is a luminance and phase-law question, not a spatial-colour one.

## Result: the bracket (2026-12-21, after the amendment 019d8f8)

**Decision by the frozen rule: inconclusive. The inconclusive part is a single number.** Of every decisional number
in 10 runs, only one crosses 0.004: **the p95 over 1′ patches at g = 5°** (full Moon outside eclipse), and only
with per-pixel opposition parameters.

Max over the decisional numbers, by run:

| Branch | Run | max | where |
|---|---|---|---|
| Hapke ratio | per-pixel B_S0, h_S (3 M forms; with or without 360 nm) | 0.0041–0.0043 | patches p95, g = 5° |
| Hapke ratio | disc-mean B_S0, h_S (3 M forms) | 0.0034–0.0036 | patches p95, g = 120° waning |
| No ratio | WAC's 60° colours | 0.0020 | patches p95 |

By case (the range over all runs):
- **Eclipse discs (case 3): ≤ 0.0006** in every run. Across the umbra and penumbra, the colour is the colour of
  the incident light; the Moon's spatial colour does not change it.
- **Maria and highlands (case 2): ≤ 0.0019.** The largest is Tranquillitatis (0.0018–0.0019 without the
  ratio) or Crisium and Serenitatis (0.0013–0.0016 with it).
- **1′ patches (case 1), p95:**
  - 0.0016–0.0034 at g = 30°–120°;
  - at g = 5°: 0.0041–0.0043 with per-pixel B_S0 and h_S, 0.0019 with their disc means, 0.0020 without the
    ratio.
- **The max over single patches** (reported, not decisional): 0.009 at g = 5° with per-pixel opposition
  parameters. Otherwise it is 0.0040 or less.

What decides the split is the spatial variation of B_S0 and h_S in the 1° maps. The opposition effect is the least
constrained part of the fit, and nothing among the WAC products witnesses it (WAC_EMP leaves out phases below
15°). Everything that does not depend on it is under the budget in both branches.

Witnesses:
- A′ passed. B is recorded (it fails, and cannot witness this).
- The incident light matches diffuse.json's direct light to 7e-16.

### Recorded, not decided: luminance

Per 1′ patch, Stellune's luminance pattern (`moon.jpg` luminance × Lommel–Seeliger) against WAC's Y_H, both
normalised to the lit disc:

| g | patches | RMS Δm | p95 \|Δm\| |
|---|---|---|---|
| 5° | 706 | 0.14 | 0.26 |
| 30° | 656 | 0.13 | 0.25 |
| 90° | 354 | 0.19 | 0.37 |

This holds for all three forms of M. It is larger than the colour question: the renderer's albedo pattern comes
from an sRGB visualisation texture, not from photometry. It is its own question for later.

## Earlier: stopped at witness B (dc3f0ce)

**A′ passed.** The stored c follows Hapke's (2012) hockey stick, c = 3.29 exp(−17.4 b²) − 0.908, to 1.3e-7 (p99,
every pixel and band). So c was not fitted independently, and it is stated in Hapke's convention: c > 0 weights
the backward lobe. The fixed values read as stored: B_C0 = 0, h_C = 1, θ̄ = 23.657° (the paper's 23.4° is
recorded), φ = 0, meaning K = 1.

**B failed under all three forms of the multiple-scattering term,** which barely differ:

| M | median \|ln\| by band (321 … 689 nm) | colour residual / colour signal |
|---|---|---|
| isotropic 1981 | 0.081 0.085 0.067 0.100 0.109 0.140 0.149 | 0.418 |
| isotropic 2002 | 0.083 0.087 0.070 0.104 0.114 0.145 0.154 | 0.416 |
| anisotropic 2002 | 0.082 0.086 0.069 0.103 0.113 0.143 0.153 | 0.415 |

The bars were 0.05 and 0.25. **No colour result was computed.**

### Diagnosis (after the stop; it decides nothing)

- **Without any Hapke ratio** (prediction = MDRHAP), the two mosaics agree better: the colour residual is 0.116 of
  the signal, and each band's spatial s.d. is 0.011. The per-pixel ratio makes the agreement worse.
- **Colour change between 60° and 30°.** The maps predict a spatial pattern with s.d. 0.014 in ln(415/689). The
  mosaic pair shows s.d. 0.0035, with slope 0.11 and r = 0.44.
- **Level.** It misses by 7–15 % per band (EMP brighter than predicted), more beyond ±40° latitude. A level
  cancels in m.
- **Why B cannot witness this.** Boyd, Robinson and Sato (2012, LPSC 43, 2795; read from LPI's PDF) built
  WAC_EMP with **one empirical photometric function for the whole map**. They fitted it on a single 15° × 15°
  region (0.5° N, 146.5° E) and left out phase angles below 15°. EMP imposes the same phase behaviour on maria
  and highlands by construction. B compares that global normalisation with Sato's per-pixel one, applied to
  largely the same images. It must disagree wherever per-pixel behaviour exists, so it cannot say whether the
  per-pixel ratio is right. This flaw is structural: it follows from how EMP was made, not from the result.
- The same abstract gives the size of the colour signal: the 689/321 ratio varies by under 3 % (s.d.) within
  the highlands, and about 7 % globally.

Among the WAC products, nothing independent witnesses per-pixel phase colour.

## Earlier: stopped at witness A (4b30088)

The pre-registered rule was met as written: no candidate reading of the Hapke model reproduces the MDRHAP mosaic to
median |ln| < 0.02 and p95 < 0.05 in every band, so the experiment stops. **No colour result was computed.**

Witness A over the 25,200 1° cells, at i = g = 60°, e = 0°:

| Candidate | pooled median |ln| | 415 nm median / p95 | 689 nm median / p95 |
|---|---|---|---|
| **back / anisotropic 2002 / half-integer** (chosen) | 0.039 | 0.019 / 0.083 | 0.083 / 0.124 |
| back / isotropic 1981 / half-integer | 0.040 | 0.018 / 0.082 | 0.085 / 0.122 |
| back / * / integer | 0.054–0.061 | 0.039 / 0.16 | 0.087–0.101 / 0.19–0.20 |
| fwd / * / * | 0.139–0.165 | 0.17–0.20 / 0.36–0.41 | 0.066–0.096 / 0.17–0.25 |

What it did establish:
- **The c lobe.** c > 0 weights the backward lobe; the forward reading is 3–4× worse.
- **The registration.** The parameter maps' pixels are centred on half-integer degrees, as their bounds say,
  not as their corner says.
- **The multiple-scattering term** is not resolved: the three forms differ by 0.001–0.007.

Inputs read along the way:
- The parameter maps' array starts at byte 7200 (their PDS3 header), not 1440 (their PDS4 label).
- The 270°–360° tiles' PDS4 corner has the wrong sign. See the amendments.
- φ is stored as 0, not the README's 1.0. Hapke's K → 1 as φ → 0, so K = 1, as the model used. B_C0, h_C and θ̄
  read exactly as documented.

### Diagnosis (after the stop; it decides nothing)

The chosen candidate's residual ln(model/MDRHAP) has two parts:

1. **A per-band offset:** −0.011 at 415 nm, rising to +0.083 at 689 nm (the model is brighter in the red). A
   per-band factor cancels exactly in the modulation m, so this part would not touch the colour question.
2. **A grey spatial scatter of ±0.075 (p95 about the median):** the same in every band and uncorrelated with w
   (|r| ≤ 0.07). Its colour part is the 415/689 residual. That has a spatial s.d. of 0.016, half the s.d. of the
   415/689 colour itself (0.031).

The parameter maps were fitted to February 2010–October 2011 (about 66,000 images). The mosaic is the median of
normalised I/F from January 2010–May 2013 (about 124,300 images). A level difference between the two is
expected. A spatial colour difference of half the signal is not.

Witness A tested something stronger than the method needs. The method uses MDRHAP's own colours and takes only the
Hapke **ratio** r(geometry)/r(60°, 0°, 60°) from the parameter maps. Witness B tests exactly that ratio against an
independent mosaic (WAC_EMP, at 30°). Under the frozen rule, B was not reached.

## Next: the user's decision

By the rule, an independent low-phase witness is now needed, and only for one narrow question: **the per-pixel
colour of the opposition effect at 1′ scale near full Moon** (g ≲ 5°). Everything else is decided under the budget
in both branches:
- eclipses;
- named maria and highlands;
- patches at g ≥ 30°.
