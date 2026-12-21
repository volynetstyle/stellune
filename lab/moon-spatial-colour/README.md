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

## Status: stopped at witness B (2026-12-21, after the amendment c8deec4)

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

A and B have both been spent. Options, none taken:
- **Bracket instead of a witness (post hoc, labelled).**
  - Run the frozen cases twice: with the per-pixel Hapke ratio (unwitnessed), and without it (variant iii, the
    mosaic's own 60° colours).
  - If both stay under 0.004, the decision does not depend on the unwitnessed part.
  - If they straddle the budget, the result is undecided.
- **An independent witness of resolved colour at low phase.** Ground-based resolved multicolour photometry near
  full Moon, or Kaguya MI/SP at low phase. Then pre-register again.
