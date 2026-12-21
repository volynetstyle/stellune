# Pre-registration: is the Moon's colour separable in space?

Written 2026-12-21, before any pixel value of the data below was read. Only their labels and READMEs have been
read (formats, geometry, coverage). Amendments go in a dated section at the end, marked as before or after the
first result.

## Question

Stellune renders the Moon's reflectance as ρ(x, λ) = k · Y_LRO(x) · ρ_ROLO(λ, g). Here Y_LRO is the luminance of
the LRO WAC mosaic in `public/textures/moon.jpg` (Rec. 709 weights on the sRGB-decoded pixels,
`src/render/decode.worker.ts`), and ρ_ROLO is the disc-integrated ROLO spectrum (`src/physics/moon.ts`). Every part
of the disc therefore has the same spectral shape at a given phase.

**Is that separation accurate enough for the colour of the Moon as it is observed?** Accurate enough means the
chromaticity error is below the budget below. The error is the Δu′v′ between the Moon's light with the measured
spatial variation of spectral shape and without it. Both are scaled to the same luminance. Disc-integrated colour
is not the question: ROLO measures it, and WAC does not replace it.

## Witness data

LROC WAC, PDS4 bundle `urn:nasa:pds:lro-l-lroc-5-rdr` (LRO-L-LROC-5-RDR-V1.0, DOI 10.17189/a6a1-mw73), served by
NASA PDS IMG at `https://pds.mcp.nasa.gov/data/store/img/lunar_reconnaissance_orbiter/pds4/lroc/lro-l-lroc-5-rdr/`.
The data are NASA's and public, with no login. Credit: NASA/GSFC/Arizona State University.

- `MDR/WAC_HAPKE` (MDRHAP): I/F normalised to i = g = 60°, e = 0° with the Hapke parameter maps. Bands 321, 360,
  415, 566, 604, 643 and 689 nm. 70° N–70° S, 400 m/px (76 px/deg). Tiles of 70° × 90° are float32 LSB, 5321 ×
  6840, after a 27,360-byte header. Each pixel is the median of the normalised I/F over about 40 months (Sato et
  al. 2014, JGR Planets 119, 1775; Sato et al. 2017, Icarus 296, 216).
- `SDP/WAC_HAPKEPARAMMAP`: 63 bands (9 Hapke parameters × 7 WAC bands), 140 × 360 at 1°. w, b, c, B_S0 and h_S
  vary. B_C0 = 0, h_C = 1, θ̄ = 23.657° and φ = 1 are fixed.
- `MDR/WAC_EMP`: an independent witness. It is normalised to i = g = 30°, e = 0° by an empirical photometric
  function (Boyd et al. 2012) from about 137,400 images, at 64 px/deg over 60° N–60° S.

Only the near side is used: longitudes 270°–360° and 0°–90°, 4 tiles per band.

## Reduction (frozen)

1. **MDRHAP.** Block means of I/F at 0.5° (from 38 × 38 px) and at 1°, per band, skipping the missing constant. A
   block more than half missing is missing. This runs in CI; the tiles are about 4 GB and never touch the laptop.
2. **Reflectance at any geometry.** ρ(x, λ; i, e, g) = MDRHAP(x, λ) · r_H(p(x, λ); i, e, g) / r_H(p(x, λ); 60°, 0°,
   60°). Here p are the parameter maps, bilinear at 1° centres, and r_H is Hapke's (2012) bidirectional
   reflectance:

   r = K · w/(4π) · μ0e/(μ0e + μe) · [p(g)(1 + B_S0·B_S(g)) + M(μ0e/K, μe/K)] · S(i, e, g),
   B_S(g) = 1/(1 + tan(g/2)/h_S), K = 1, B_C0 = 0, and Hapke's 1984 roughness with θ̄ = 23.657°.

   The paper itself is not available to the lab. Two choices are therefore set by a witness, among these
   candidates only:
   - the double Henyey–Greenstein lobe that c weights: c > 0 backward, or c > 0 forward;
   - the multiple-scattering term M: isotropic H(μ0e)H(μe) − 1 with the 1981 H, the same with the 2002 H, or the
     2002 anisotropic form with the double HG's Legendre coefficients.
3. **Witness A, which selects.** I/F = π·r_H(p; 60°, 0°, 60°) against the 1° MDRHAP means, over every cell and
   band. The candidate with the smallest median |ln ratio| is taken. It must reach median < 0.02 and p95 < 0.05
   in every band, or the experiment stops.
4. **Witness B, which checks and selects nothing.** The selected model's prediction at 30°/0°/30° (step 2) against
   the 1° WAC_EMP means. Reported:
   - the median |ln ratio| per band;
   - the spatial scatter of the 415/689 colour-ratio residual, as a fraction of the spatial scatter of 415/689
     itself.
   Pass: median < 0.05, and that fraction < 0.25. A failure is reported, and the results below are labelled
   unwitnessed.
5. **Spectral shape relative to the disc.** For each geometry: Y_H(x) is ρ weighted by ȳ × the solar spectrum. The
   shape is s(x, λ) = ρ/Y_H. The modulation is m(x, λ) = s(x, λ) / s̄(λ), where s̄ is the mean of s over the lit
   disc, weighted by its light (projected area × ρ × ȳ). Any per-band calibration factor of WAC cancels in m.
   Between band centres m is linear in λ; below 360 nm and above 689 nm it holds its end values.
6. **What is rendered.** Measured: Y · ρ_ROLO(λ, g) · m(x, λ). Separable: Y · ρ_ROLO(λ, g). These use the same Y
   and the same incident light, on the 1-nm grid of `lab/moon-colour/optics.py` (CIE 1931 2°, the renderer's
   solar band means and ROLO as `moon.ts` holds it). ROLO is not fitted to WAC, and WAC's level is not used.

## Cases (frozen)

Sun and observer at infinity. The sub-observer point is at 0° N, 0° E, with no libration. The sub-solar point is on
the equator at longitude +g (waxing) or −g (waning).

1. **The lit Moon, resolved.**
   - g = 5° (the full Moon outside eclipse), and 30°, 60°, 90° and 120°, waxing and waning: 9 geometries.
   - Patches are 1′ squares on the sky, the naked eye's resolution: 1/31.1 of the disc's diameter.
   - Patches more than 10 % unlit, or outside 70° N–70° S, are left out.
   - Statistics: the median, p95 and max Δu′v′ over the patches.
2. **Maria and highlands.** Named regions at g = 5°, 30° and 90° (waxing and waning where lit), as circles on the
   surface:

   | Region | Centre | Radius |
   |---|---|---|
   | Mare Tranquillitatis | 8.5° N, 31.4° E | 290 km |
   | Mare Serenitatis | 28.0° N, 17.5° E | 300 km |
   | Mare Imbrium | 32.8° N, 15.6° W | 560 km |
   | Mare Crisium | 17.0° N, 59.1° E | 270 km |
   | Oceanus Procellarum | 18.4° N, 57.4° W | 600 km |
   | Southern highlands | 40° S, 10° E | 500 km |
   | Highlands west of Descartes | 11° S, 10° E | 200 km |

3. **The Moon in eclipse, unevenly lit.**
   - The incident light is E(x, λ) on the 16 renderer bands, in Stellune's clear atmosphere (`CLEAR_SKY`): the
     direct light from `limb.run()` (0–7000 km, 10 km steps) plus the scattered light from
     `lab/eclipse-limb/out/diffuse.json` (committed, 0–4800 km, zero beyond; the solid Sun dominates there).
   - Both are frozen before this experiment and know nothing of WAC.
   - The disc's centre is 600, 2800 or 4600 km from the shadow's axis: deep, the far limb at the umbra's edge, and
     half in the penumbra. The axis lies on the selenographic equator, in each of the two directions east and
     west: 6 cases.
   - g = the centre's distance as an angle, with Earth–Moon 384,400 km.
   - Statistic: Δu′v′ of the whole disc.

## Budget and decision (frozen)

Budget: **Δu′v′ < 0.004**, the screening threshold of `lab/moon-colour`, borrowed from the `eye.colour` budget. It
is not a contract of its own.

**Keep Y_LRO · ρ_ROLO** if every decisional number is below the budget:
- p95 of the patches in each geometry of case 1;
- every region of case 2;
- every disc of case 3.

**Otherwise,** the next step is the smallest spatial spectral correction that brings them under the budget. It is
pre-registered separately; nothing is designed now.

The max over patches is reported but does not decide: single 1′ patches such as Aristarchus are extreme.

The decision must hold under each variant below. If it does not, the result is reported as undecided, with the
variant that splits it:
- (i) per-pixel B_S0 and h_S, against their disc means per band (WAC's coverage near opposition is not documented
  to the lab);
- (ii) 360 nm used, against values held from 415 nm downward;
- (iii) the Hapke geometry ratio of step 2, against none (the 60° colours used at every phase).

## Recorded, not decided: luminance

On the same patches, at g = 5°, 30° and 90°, the lab records Stellune's luminance pattern against WAC's:
- Stellune's: Y_LRO from `moon.jpg`, the same decode, times the Lommel–Seeliger law;
- WAC's: Y_H at that geometry.

Both are normalised to the lit disc. The lab reports the RMS and p95 of |Δm| over the patches. This is a separate
question about luminance, kept out of the colour decision.

## Not in this experiment

- The opposition surge as a disc-integrated brightness, k_Moon(α → 0): that is the next witness.
- Earthshine's own colour.
- Libration.
- The renderer's chromatic solar limb darkening in the penumbra: limb.py's grey u = 0.6 serves.

## Amendments

### Before any pixel (2026-12-21, from the labels only)

1. **Pixel registration, from the PDS4 labels' upper-left corners.**
   - MDRHAP: centres on the 1/76° grid. The north tiles run 70° … 0° (5321 lines), the south tiles −1/76° …
     −70° (5320 lines), so no row is shared.
   - WAC_EMP 64P: centres 1/64° apart, 59.984° … 0° in the north and −1/64° … −60° in the south.
   - Every tile's PDS4 offset and shape are checked against its attached PDS3 header; a mismatch stops the
     reduction. This is needed: the parameter maps' PDS4 label gives the array offset as 1440 bytes, but their
     PDS3 header (`^IMAGE = 6`, `RECORD_BYTES = 1440`) puts it at 7200. 7200 + 63 · 140 · 360 · 4 is the file's
     size, and the file's MD5 is the label's. The lab reads the parameter maps from byte 7200.
   - The PDS4 labels of the 270°–360° tiles give their upper-left corner as x = −270° (−8,187,504 m), while their
     bounds and their PDS3 `SAMPLE_PROJECTION_OFFSET` give +270°. The first reduction (CI 50903984596) followed
     the corner and binned those tiles at +90°, leaving the west half empty. Only the pixel counts showed this; no
     value was used. The tile's longitude now comes from its west bound, and only the sub-pixel offset (−0.5 px
     in every tile) from the corner. A grid with any empty cell stops the reduction.
2. **The reduction keeps 0.5° cells with their valid and total pixel counts,** for MDRHAP and WAC_EMP alike. The 1°
   cells of the witnesses are sums of 2 × 2 of them. A cell (0.5° or 1°) with under half its pixels valid is
   missing, as step 1 said.
3. **The parameter maps' registration is ambiguous.**
   - (a) The label's corner puts the centres on integer degrees: latitude 69° … −70°, longitude 0° … 359°.
   - (b) The label's bounds (70° N–70° S over 140 lines) imply half-integer centres.

   Witness A therefore chooses among 2 (lobe of c) × 3 (M) × 2 (registration) = 12 candidates, by the same rule.
   Its 1° MDRHAP cells follow each candidate's registration. Witness B, and everything after it, uses the chosen one.

### After witness A (4b30088): A was specified too strongly (post hoc, labelled)

Witness A failed its bar, and no colour was computed. Its premise was wrong, not only its outcome. The source
is Sato et al. (2014), JGR Planets 119, 1775 (https://agupubs.onlinelibrary.wiley.com/doi/full/10.1002/2013JE004580),
as read by the user; the lab could not open the text.

- **The normalisation.** It is nI/F = (I/F)_obs · M(P; i_s, e_s, g_s) / M(P; i, e, g).
- **What the parameter maps provide.** The ratio of the photometric function between geometries, not each
  pixel's reflectance. The mosaic keeps the observed pixel-scale I/F.
- **How the parameters were fitted.** Per 1° × 1° tile, after albedo filtering and angle binning. A tile can hold
  several albedo populations, and one was chosen for the fit.

**Rebuilding the absolute 60°/0°/60° mosaic from 1° parameters is therefore not an invariant the product
promises.** A's per-band offset and grey spatial scatter are what that would produce. The paper also says the
normalised I/F is not pure compositional reflectance: physical-state and phase-function differences between maria
and highlands remain in it.

Changes, fixed before anything below is run:

1. **A′ replaces A.** It checks only the conventions the product must obey, and chooses nothing by fit quality.
   - The fixed parameters as the file stores them: B_C0 = 0, h_C = 1, θ̄ = 23.657° and φ = 0, meaning K = 1. This
     check already passed in 4b30088. The paper fixed θ̄ = 23.4°; the product's 23.657° is used, because the
     product normalised the mosaic. The paper's φ = 1 cannot enter Hapke's K, which holds only for φ < 0.752.
   - c follows b by Hapke's (2012) hockey stick, c = 3.29 exp(−17.4 b²) − 0.908. That relation is stated in
     Hapke's convention, where c > 0 weights the backward lobe (1 − 2b cos g), so it fixes the lobe. Pass: p99 of
     |c − c(b)| < 0.01 over every valid pixel and band. A failure stops the experiment.
2. **Registration: half-integer degrees, a priori,** as the parameter maps' bounds say (140 lines for 70° N–70° S).
   Their corner is not trusted, since the PDS4 corners of this bundle are shown wrong twice. Old A pointed the
   same way, but it is not used.
3. **The multiple-scattering term is a variant, not a choice:** isotropic 1981, isotropic 2002 and anisotropic
   2002. B is reported for each of the three. The decision must hold under all three, as under variants (i)–(iii).
4. **B becomes the main witness. Its test and its bars stay as frozen in step 4:**
   - WAC_EMP(x) / MDRHAP(x) against M(P_x; 30°, 0°, 30°) / M(P_x; 60°, 0°, 60°) at 1° cells;
   - median |ln| < 0.05 per band;
   - the 415/689 colour residual's scatter < 0.25 of the scatter of the 415/689 colour itself.

   Failing B stops the experiment, which changes step 4, where a failure only labelled the results unwitnessed.
   Δu′v′ is computed only after A′ and B pass.

### After witness B (dc3f0ce): a bracket instead of a witness (post hoc, labelled; decided by the user)

B cannot witness per-pixel phase colour, because WAC_EMP is normalised by one global empirical function (Boyd et
al. 2012). Among the WAC products, no independent witness of the transport between geometries remains. The
question becomes one of robustness to an unwitnessed operator:

- **"Hapke ratio" branch:** ρ_low phase = ρ_WAC60 × r_H(geometry)/r_H(60°, 0°, 60°). This is the frozen base
  case, plus variants (i) per-pixel against disc-mean B_S0 and h_S, and (ii) without 360 nm. Each runs under all
  three forms of M: 9 runs.
- **"No ratio" branch:** ρ_low phase = ρ_WAC60. This is variant (iii), run as frozen.

The branches change only how spectral shape is carried between geometries. The disc's scalar brightness (the
opposition surge) does not enter: Δu′v′ compares spectra of equal luminance, and m is normalised to the disc's
mean shape. In the Hapke branch the ratio also moves each spot's luminance, so the weights inside a patch or disc
move with it, as one operator.

**Decision, over every run of both branches,** with the decisional numbers of the frozen cases and the budget
0.004:
- all below: keep Y_LRO · ρ_ROLO, and close the Moon's spatial colour;
- all above: spatial colour is needed, whatever the true transport;
- mixed: **inconclusive**. Only then is an independent low-phase witness looked for.

No new parameter, no fit, no new dataset. A′ stays as a precondition (it passed). B is kept in the record, and no
longer gates.

### Frozen at 7e01b60 (the bracket's result)

The bracket's result is final for this experiment: inconclusive only for 1′ patches at g = 5° with per-pixel
B_S0 and h_S. No Hapke or Sato parameter, branch, variant or case changes after an independent witness has been
seen. That witness is M3 (`lab/moon-opposition/`). Its verdict either gives the per-pixel opposition parameters a
witness, or drops them as an unproven degree of freedom (disc means). It does not reopen this experiment.
