# Validation of the frame and catalogue changes

The comparison starts at `e793e1c`. The external fixtures, recorded images and existing error limits
were held fixed. [The contract](semantics.ts) defines each quantity and its tolerances. Rebuild with
`pnpm data:catalog`, then run `pnpm typecheck`, `pnpm test` and `pnpm build` before the browser checks.
Use the same GPU for both sides of any image or timing comparison.

## Independent references and observations

| Quantity | Comparison | Result |
| --- | --- | --- |
| Airless apparent directions | 9 bodies × 12 dates in 2026–27 × Kyiv, Quito and Tromsø. Frozen [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/manual.html) azimuth and elevation, measured from the observing site | Without fitting rotation to positions, the largest residual used 86% of its budget (Moon, 2027-03-22). With the common rotation fit the maxima were 0.034″ for the Sun and Moon and 0.047″ over all bodies (Uranus). |
| Earth rotation | [IERS](https://datacenter.iers.org/productMetadata.php?id=6) UT1 and the local meridian correction from polar motion, past instants only | Maximum absolute difference 3.50 ms. Predicted dates use Horizons sidereal time in the independent direction check. |
| Apparent star positions | 408 Astropy/ERFA reference directions of bright and fast-moving stars with IERS Earth orientation | Maximum separation 0.0004″. |
| V magnitudes | Sun from the spectrum, Moon against the Allen curve over 10°–150°, planets against Horizons | Worst signed differences of −0.011, +0.066 and −0.106 mag respectively. Mars lacks the longitude terms discussed by [Mallama & Hilton (2018)](https://arxiv.org/abs/1808.01973). |
| AM1.5 normal illuminance | [ASTM G173](https://www.nlr.gov/grid/solar-resource/spectra-am1.5), direct plus circumsolar spectrum weighted by the CIE photopic response | 98,781 vs 97,142 lx (+1.69%). The solar aureole and narrow absorption features limit agreement. |
| Moonless twilight at Paranal | Nine zenith samples against the V fit in [Patat et al. (2006), table 1](https://www.eso.org/~fpatat/science/skybright/twilight.pdf#page=5), solar zenith angles 95°–105° | RMS 0.076 and maximum 0.174 mag/arcsec². A separate night sample gave 21.46 vs 21.7 mag/arcsec². The conversion from photopic luminance to V is approximate. |
| Moonlight near Vienna, 2016-11-14 | Exceptional full Moon measured by [Kyba, Mohar & Posch (2017)](https://academic.oup.com/astrogeo/article/58/1/1.31/2938119) | Total horizontal 0.243 vs 0.26 lx, total normal 0.294 vs 0.30 lx. The local aerosol and weather history is uncertain. |

The first four rows use `pnpm test`, the last three use `pnpm check:photometry`. Horizons and the local
ephemeris share underlying astronomical data. This checks the implementation and conventions, including
the observer and time scales. It cannot establish the absolute accuracy of the underlying ephemeris.

## Numerical checks of production WGSL

`pnpm check:models` invokes the shader functions in compute probes. Each number below is a maximum
over a finite sample. The probes isolate numerical errors from exposure, projection and screen encoding.

- **Star directions** — All 1,950,888 records at 2026-08-12 21:30 UTC in Kyiv, before refraction.
  GPU vs CPU double precision reached 0.03926″ at record 1,554,668, within 0.05″. Both use the same
  catalogue and physical model. The separate ERFA sample above tests the model.
- **Mesopic coefficient** — 125 combinations of 0.0001–100 cd/m² and five scotopic/photopic ratios
  from 0.5 to 3. Compare GPU bisection with fixed-point iteration using 683/1700 in
  [CIE 191 MES2](https://www.cie.co.at/publications/recommended-system-mesopic-photometry-based-visual-performance)
  ([equations](https://repo.lib.tut.ac.jp/record/2020/files/o243.pdf#page=31)).
  Maximum absolute difference 0.0000196, limit 0.0001.
- **Pixel-integrated point spread** — 250 samples, FWHM 1.6–16 pixels, compared with 32 × 32
  composite Simpson quadrature of a normalized [Moffat profile](https://docs.astropy.org/projects/photutils/en/stable/api/photutils.psf.MoffatPSF.html).
  For the chosen β = 3, α/FWHM = 1/(2√(2^(1/3) − 1)) ≈ 0.98072958835.
  Correcting the shader's 0.9805652 reduced the maximum per-pixel error from 0.00006224 to
  0.00000701 of unit flux, below 0.00001. β is a rendering choice. Observed seeing profiles vary
  ([Trujillo et al. 2001](https://academic.oup.com/mnras/article/328/3/977/1247204)).

## Physical verification of transport, discs, the Moon and the eye

Run with `pnpm check:physics`. The references were rebuilt with
`uv run --python 3.13 tools/references/transfer.py`. Each row is a frozen check unless marked
*experiment*. Experiments were one-off runs with the shader's own probe, not regression checks.

| Quantity | Independent reference | Result |
| --- | --- | --- |
| Sky radiance, clear day (`sky.radiance`) | [PythonicDISORT](https://pythonic-disort.readthedocs.io/) 1.6, 64 streams, same column; 4 skies × 35 rays × 16 bands | Worst 44.4%, p95 21.0%. Converged to 0.24% (48 vs 64 streams). |
| HDR scene (`scene.xyzv`) | The same spectra through the CIE functions, against `readScene` pixels | Worst 18.4%, p95 11.6%. GPU spectra through the CPU projection: 0.108%. |
| Cause of the sky error (*experiment*) | DISORT and GPU rerun with a black surface, then with g = 0 | Black surface: the red excess falls from +27% to −1.3% (noon). Light the GPU scatters back from the ground is 1.3–2.2× DISORT's and grows with aerosol. With g = 0 every band is within 7% (3.2% black). The error is the isotropic phase given to higher orders and to ground-reflected light, against strongly forward-scattering aerosol. |
| Measured sky (*experiment*) | Kider et al. (2014), Cornell, 2013-05-27, 4 times × 80 directions, 1 nm spectra averaged to 16 bands | Default sky: median 7.8%, p90 24.5% in luminance; RMSE 10.3–15.0 mW m⁻² sr⁻¹ nm⁻¹. [Bruneton (2017)](https://arxiv.org/abs/1612.04336) reports 11.45 for libRadtran fitted to the same data and 11.3 for the best graphics models. Aureole (10–30° from the Sun) +14…+26%, 30–60° −8.5…−15%. |
| Extinction (`extinction.paranal`) | [Patat et al. (2011)](https://doi.org/10.1051/0004-6361/201015537) Table B.1, 600 spectra | With the measured pressure, ozone and aerosol law, worst 0.0058 mag/airmass at 392–668 nm. The default clear sky gives half the measured aerosol above 2635 m. |
| Lunar spectrum (`moon.spectrum`) | NIST Whipple, [Cramer et al. (2013)](https://doi.org/10.6028/jres.118.020), 7 bands | ROLO is low by 6.55% on average (−3.9…−8.4%). [LIME (2024)](https://acp.copernicus.org/articles/24/3649/2024/) finds ROLO 3–5% below its own scale. No scale change on one night. |
| Scattered moonlight (*experiment*) | Krisciunas & Schaefer (1991) fit to Mauna Kea data, with Stellune's own k_V = 0.123 | 65 directions at 15–90° from a 4.4° phase Moon: Stellune 0.13 mag fainter, RMS 0.175 mag. KS91 claims 8–23%. |
| Refraction (`refraction.ray`) | US76 analytic layers, adaptive quadrature of −tan Z d ln n | 0.051″ at 542.5 nm, inverse 0.040″. Linear dispersion scaling: 5.25″ at −1°. Observed horizon refraction varies by σ = 0.175° (Sampson et al. 2003): 4 orders of magnitude more. |
| Disc radiometry (`scene.discs`) | Integral of disc radiance cos θ dΩ against direct normal illuminance | Sun 0.054% after the storage scale fix (was 6.88%, 16,582 clipped values). Moon 1.98%. |
| Dark sky (`sky.dark.paranal`) | [Patat (2003)](https://arxiv.org/abs/astro-ph/0301115), mean dark-time zenith V 21.61 | 10 of 12 monthly nights selected: mean 21.52, RMS 0.18. |
| Adaptation, ground (`eye.adaptation`, `ground.lambert`) | Analytic step response, CIE 191 fixed point, ∫cos θ dΩ = π | 19 steps within 2·10⁻⁴; white ground within 10⁻⁵. Time constants (0.4 s, 3 s) are rendering choices: rod dark adaptation takes 30–50 min ([Lamb & Pugh 2004](https://pubmed.ncbi.nlm.nih.gov/15177205/)). |

The DISORT reference is scalar and plane-parallel. Polarization changes the clear-sky radiance by
much less than model–measurement differences ([Bruneton 2017, §14.4](https://arxiv.org/abs/1612.04336)),
but can exceed 10% near 90° at Rayleigh optical depth ~1 (Mishchenko et al. 1994).

## Regression checks

- `pnpm check:invariants` kept the scene and mask exact for all 15 views. The point pass changed
  with the corrected width. Maximum centroid displacement was 0.004 px and the largest 8-bit page
  channel difference was 2. All 20 searches, 11 panels, 3 relations and 3 taps matched.
- `pnpm check:cycle` reproduced all 10,800 sky texels bit for bit. `pnpm check:stars` measured
  flux spreads of 0.06% for Sirius, 0.05% for Jupiter and 0.04% for Venus across five fields and
  six subpixel offsets, below 0.3%. Also run `pnpm check:angular`, `pnpm check:landscape`,
  `pnpm check:gpu` and `pnpm check:site`.
- Decoding format v3 and comparing all 55 original columns byte for byte, including the atlas
  directions reconstructed from the catalogue, gave identical values. The two gzip files shrank
  from 1,075,686 to 631,637 bytes (catalogue 421,140 and atlas 210,497). The older JSON files
  were smaller at roughly 295 kB.

## Cost on this machine

`pnpm check:alloc` measured 2,507 bytes/frame paused, 60,616 running, 83,065 in daylight and
13,503 panning. The paused loop still draws and presents frames, creating WebGPU command encoders,
passes, canvas views and command buffers. The running clock also allocates in ephemeris and
apparent-position calculations. Daylight depends on the number of lunar integrations in the sample.

`pnpm bench 6` on Intel Iris Xe (gen-12lp) at 1920 × 1080 gave a 16.70 ms median frame interval
and 16.90 ms p95 in the wide night scene. Individual GPU pass times varied substantially.
Across separate application runs, the points median went from 1.51 to 3.94 ms while culling
went from 0.355 to 0.767 ms. These runs alone cannot isolate a shader change.

To isolate step C (`b3066f4`), run `pnpm bench:points 1b12f21 e793e1c` with both revisions available.
The harness swaps only `points.wgsl` in the current application. It uses the same viewport, a stopped
clock, hidden labels and 5 seconds per shader, then repeats in reverse order. We ran this sequence
twice. Each cell gives the median of four run medians in milliseconds, followed by their range.

| Scene | Before C | At e793e1c | Corrected width |
| --- | ---: | ---: | ---: |
| Night, 120°, points | 0.828 (0.656–0.957) | 1.512 (1.432–1.568) | 1.692 (1.464–1.870) |
| Night, 120°, cull | 0.447 (0.347–0.531) | 0.355 (0.354–0.386) | 0.394 (0.361–0.423) |
| Venus, 0.2°, points | 0.036 (0.029–0.040) | 0.038 (0.036–0.041) | 0.038 (0.032–0.044) |
| Venus, 0.2°, cull | 0.054 (0.044–0.060) | 0.499 (0.430–0.528) | 0.487 (0.447–0.531) |

The wide view still pays for pixel integration. On Venus the draw cost is small, but the culling
pass also normalizes resolved discs. The post-C timings overlap, so attributing their difference
to the width correction would require more control over GPU load and clock frequency.
The integrated profile is retained for subpixel flux stability.
