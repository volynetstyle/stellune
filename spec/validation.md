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

Full spectral radiance per ray, the full XYZV scene and the adaptation process still lack independent
end-to-end checks. The lunar irradiance curve and refraction have only peer-model comparisons.
Refraction differed by up to 4.8% below 2° elevation and 4.3% above. A matching screenshot or a correct
MES2 coefficient cannot close those gaps.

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
