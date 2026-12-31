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
| V magnitudes | Sun from the spectrum, Moon against the Allen curve over 10°–150°, planets against Horizons | Worst signed differences of −0.011, −0.041 (on the air-LUSI scale; +0.066 on ROLO's) and −0.106 mag respectively. Mars lacks the longitude terms discussed by [Mallama & Hilton (2018)](https://arxiv.org/abs/1808.01973). |
| AM1.5 normal illuminance | [ASTM G173](https://www.nlr.gov/grid/solar-resource/spectra-am1.5), direct plus circumsolar spectrum weighted by the CIE photopic response | 98,781 vs 97,142 lx (+1.69%). The solar aureole and narrow absorption features limit agreement. |
| Moonless twilight at Paranal | Nine zenith samples against the V fit in [Patat et al. (2006), table 1](https://www.eso.org/~fpatat/science/skybright/twilight.pdf#page=5), solar zenith angles 95°–105° | RMS 0.18 and maximum 0.335 mag/arcsec², too dark early in twilight (limits 0.30 and 0.50). Before sunlight was bent on its way into the air: 0.25 and 0.455, and 0.135 and 0.284 with Paranal's 258 DU of ozone. The isotropic multiple scattering had given 0.076 and 0.174 by over-brightening, which the Monte Carlo below shows. Night sample 21.46 vs 21.7 mag/arcsec². The conversion from photopic luminance to V is approximate. |
| Moonlight near Vienna, 2016-11-14 | Exceptional full Moon measured by [Kyba, Mohar & Posch (2017)](https://academic.oup.com/astrogeo/article/58/1/1.31/2938119) | Total horizontal 0.261 vs 0.26 lx, total normal 0.317 vs 0.30 lx (ROLO's own scale: 0.243 and 0.294). The local aerosol and weather history is uncertain. |

The first four rows use `pnpm test`, the last three use `pnpm check:photometry`. Horizons and the local
ephemeris share underlying astronomical data. This checks the implementation and conventions, including
the observer and time scales. It cannot establish the absolute accuracy of the underlying ephemeris.

## Numerical checks of production WGSL

`pnpm check:models` invokes the shader functions in compute probes. Each number below is a maximum
over a finite sample. The probes isolate numerical errors from exposure, projection and screen encoding.

- **Star directions** — All 1,950,303 records at 2026-08-12 21:30 UTC in Kyiv, before refraction.
  GPU vs CPU double precision reached 0.03714″ at record 1,616,941, within 0.05″. Both use the same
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
- **A bright disc from seeing to the eye** — `pnpm check:halo`, 12 views of Venus, Jupiter and Uranus from 0.2° to
  0.0025°. An independent convolution of the image without seeing finds the air's FWHM within 1 % (limit 2 %) where it
  spans five pixels. The light the eye adapts to is compared with the model of
  [Vangorp et al. (2015)](https://doi.org/10.1145/2816795.2818086) on every pixel in Float64, with the whole transfer
  function of the optics (`checks/retina.ts`): within 2 %, and 3.5 % at 0.2° (limit 6 %). At 0.2° 0.04 % of the naked
  view is left on the retina.
  - The halo of Venus was exposure and not seeing. At 0.05° its light past the limb was visible (32 of 255) to 10.5″, now
    to 6.3″.
  - The exposure still followed the size of the disc after that: the exposed peak of Venus was 1.09, 0.44, 0.34 and 0.32
    from 0.1° to 0.0125°. Two causes. The model's input is the light on the retina, and the scatter of the eye's optics was
    missing, so the black sky beside a small disc counted in full. And the adapted luminance, fitted to detection
    thresholds, was shown mid-grey whatever it was. With the optics and the cube root of CIECAM02 the light on the
    display goes from 0.94 to 0.72 of white (a factor of 1.29, before 2.16; the limit is 1.25 for discs over 80 pixels).
    The rest is the model: a disc of 0.9° on the retina does not fill the eye's pooling, one of 7° does.
  - Discs are no longer one grey: at 0.05° the brightest place of Venus is at 0.81 of white and of Jupiter at 0.40, and
    Uranus at 0.01° is at 0.31.
- **The white of every place of a magnified view** — `pnpm check:white`, 10 views after two minutes: the Moon from 1.5° to
  0.2°, at the quarter and low in dusk, Jupiter, Venus at dawn and by day, and a dusk without a body. The gains of every
  cell are compared with the model on every pixel in Float64. On the discs they agree within 0.3 % (limit 1 %). Over the
  whole view 99 % of the cells agree within 2.2 % (limit 2.5 %) and all within 2.6 % (limit 3.5 %). The largest are where the
  wide scatter of a warm disc is as bright as a blue sky: there the Gaussians of the meter fall short of the optics.
  - The map belongs to the frame it is applied to. In `5a284d4` it was found in the frame before, which no view at rest
    can show. Now the first frame after a turn by 0.4 of the view has the same map as the next one, to the bit. The map of
    the last frame would be off by up to 17 %, and by 11 % on the disc of Venus by day. It also holds in the first frame on
    a target of another size, within 3.2 %.
  - With the body at the edge of the view the dark sky 7° to 10° past its limb is off by up to 7.7 % (limit 8 %): the widest
    Gaussian has ended there and the scatter has not. On a day sky the error is 0.5 %.
  - The disc is found by its place and radius, and a check without a cell on it fails. Before, Venus at 0.1° had none. It has
    one now, so that view says little about a pattern.
  - The Moon's light reaches the colour of the eye. Its blue (CAT02 S) is now raised by 18 % at every zoom and by 55 % low
    in the dusk, a fifth each from the place and from the memory of the gaze. It stays warm: the rest of adaptation comes
    from surroundings that an eyepiece does not show. The exposure is as before.
  - The eye paints no pattern on a disc: over the lit face the gains move a white by at most Δu′v′ 0.0025, on the Moon low in
    the dusk, and 0.0007 high at night (limit 0.004, the resolution of `eye.colour`).
  - Refused: the part at once (60 %) from the rest of the view. It turned the day sky around Venus grey. Weighted by the
    luminance of the places it also drew the maria bluer than the highlands, by 9 % in S, and by 7 % low in the dusk when
    places down to 1/30 counted in full.

## Physical verification of transport, discs, the Moon and the eye

Run with `pnpm check:physics`. The references were rebuilt with
`uv run --python 3.13 tools/references/transfer.py`. Each row is a frozen check unless marked
*experiment*. Experiments were one-off runs with the shader's own probe, not regression checks.

| Quantity | Independent reference | Result |
| --- | --- | --- |
| Sky radiance, clear day (`sky.radiance`) | [PythonicDISORT](https://pythonic-disort.readthedocs.io/) 1.6, 64 streams, same column (including the free troposphere); 4 skies × 35 rays × 16 bands | Worst 2.17%, p95 1.29%, bias −0.62%. With fewer directions and steps in the first order, until 2026-12-29: worst 3.54%, p95 2.49%. Before the anisotropic multiple scattering: worst 44.4%, p95 21.0%. DISORT converged to 0.25% (48 vs 64 streams). |
| HDR scene (`scene.xyzv`) | The same spectra through the CIE functions, against `readScene` pixels | Worst 1.37%, p95 1.07% (was 2.79% and 2.47%, before that 18.4% and 11.6%). GPU spectra through the CPU projection: 0.18%, the skies between slices included. |
| The sky between those kept (`sky.radiance.table`) | The same radiance computed for the very height and spectrum of its sources, 19 skies × 768 directions: noon, sunset, twilight in steps to −28°, a full, a young and an eclipsed Moon | Worst 0.62% in luminance, 0.62% in V′, 0.0012 in u′v′ (0.0002 by the Sun alone); the mean of a sky within 0.12%. |
| Light of the sky on the landscape (`ground.skylight`) | The same integral over the sky map that is drawn, 4 skies | Worst 1.8%. Until 2026-12-29 it came from harmonics of the map to degree 2. |
| Cause of the old sky error (*experiment*) | DISORT and GPU rerun with a black surface, then with g = 0 | Before: black surface cut the red excess from +27% to −1.3%; with g = 0 every band was within 7%. The cause was the isotropic phase given to higher orders and to ground light. Now per band: production 2.2–2.7%, black 2.3–2.8%, g = 0 0.9–2.6%, g = 0 black 0.9–2.2%: no longer depends on the phase function. |
| Multiple scattering resolution (*experiment*) | The same production code at higher settings | 6 vs 4 orders 0.11%; degree 12 vs 8 0.48%; 16 vs 8 azimuths 0.13%; 64×32 vs 32×16 table 0.41%. Single scattering at 32 log-mean steps is within 1.17% of an exact plane-parallel integral. |
| Twilight transport (*experiment*) | Independent backward Monte Carlo in spherical geometry (delta tracking, local estimates), Paranal zenith, 542.5 nm | GPU / MC at Sun −5.7°, −6.8°, −8.0°, −9.1°: 0.90, 0.94, 0.91, 1.15 (MC noise ±3.6, 6.4, 11, 19%). The isotropic model gave 1.09, 1.24, 1.21, 1.38: it over-brightened twilight. |
| Twilight with bent sunlight (*experiment*) | Random walks in the same air in spherical geometry, all orders, sunlight along bent and spread rays; 31 directions × 16 bands ([lab/twilight](https://github.com/volynetstyle/stellune/tree/lab/twilight/lab/twilight)). The walks agree with [sasktran2](https://github.com/usask-arg/sasktran2) within 0.27% where the light is only bent | With the Sun at 5°, 0°, −3°, −6°, −9°, luminance: zenith −0.1, −0.1, +1.1, −1.3, −3.8% (straight rays: +0.4, −0.7, −6.7, −11.2, −9.8%), worst direction −1.6, −4.2, −5.5, −5.2, −11.6% (−1.1, −15.0, −16.5, −19.7, −19.0%). Worst Δu′v′ 0.0010, 0.0013, 0.0031, 0.0109, 0.0177 (0.0007 to 0.029). Too blue at −6° and below by the scattering tables; repaired on 2026-12-29, next row. |
| Twilight with a finer light field (*experiment*) | The same walks, lines of sight straight as theirs ([lab/time-scrub](https://github.com/volynetstyle/stellune/tree/lab/time-scrub/lab/time-scrub)); and the same tables with twice the heights of the Sun, more directions and steps | With the Sun at 5°, 0°, −3°, −6°: worst luminance 1.6, −0.9, −2.0, 4.0%, worst Δu′v′ 0.0006, 0.0008, 0.0013, 0.0032 (gate 0.005). At −9° −5.3%, where the walks are too noisy to judge the colour. Against the finer tables: up to 0.5% by day and at sunset, 1.8% at −9°, 2.9% at −14°, 6.7% at −20°. The tables before were 12% too dark or bright at −8° to −10° and 1.7 to 3 times too bright from −16° to −20°, in steps as the Sun sank. |
| Measured sky (*experiment*) | Kider et al. (2014), Cornell, 2013-05-27, 4 times × 80 directions, 1 nm spectra averaged to 16 bands | Default sky: median 10.2%, p90 22.7%, bias +5.0% in luminance; RMSE 12.2–17.8 mW m⁻² sr⁻¹ nm⁻¹ (isotropic model: 7.8%, 24.5%, 10.3–15.0). Aureole (10–30° from the Sun) +31…+46%, 90–180° +11%. Without the free troposphere: median 9.5%, bias −1.0%, aureole +16…+30%. The transport is fixed by DISORT; what remains is the default aerosol against that day's, which was not measured. [Bruneton (2017)](https://arxiv.org/abs/1612.04336) reports RMSE 11.45 mW m⁻² sr⁻¹ nm⁻¹ for libRadtran fitted to the same data. |
| Extinction (`extinction.paranal`) | [Patat et al. (2011)](https://doi.org/10.1051/0004-6361/201015537) Table B.1, 600 spectra | Unfitted: measured pressure (743.6 hPa) and ozone (258 DU), default aerosol. Worst 0.0065 mag/airmass (592.5 nm, Chappuis). Aerosol τ₅₅₀ above 2635 m: 0.0265 vs 0.0273 measured; without the [OPAC](https://doi.org/10.1175/1520-0477(1998)079%3C0831:OPOAAC%3E2.0.CO;2) free troposphere it was half. |
| Lunar reflectance (`moon.airlusi`) | NIST [air-LUSI](https://doi.org/10.18434/mds2-3397) 2022, SI-traceable from 20 km ([Woodward et al. 2022](https://doi.org/10.1088/1681-7575/ac64dc)), k=1 ≲ 0.7%; 4 waxing nights, 13°–60° | ROLO alone was low by 7.9, 6.9, 6.0, 6.5% (ȳ × solar weighted; 6.9, 6.0, 5.1, 5.6% as a plain mean of the 417–742 nm bands). One scale, ×1.073, from these nights: residuals −1.18, −0.07, +0.91, +0.34%. Per band −2.5…+6.5%: ROLO's spectral shape, kept. |
| Lunar spectrum (`moon.spectrum`) | NIST Whipple, [Cramer et al. (2013)](https://doi.org/10.6028/jres.118.020), 7 bands, waning ~25°: independent of the scale | Mean +0.28%, −1.7…+3.1% (ROLO alone: −6.55%, −8.4…−3.9%). [LIME D6 (2025)](https://lime.uva.es/wp-content/uploads/2025/11/D6_COMPARISON_MODEL_TO_SEVERAL_DATASETS_final.pdf): LIME is 3–5% above ROLO and 1.8% (2019, 10°–59°) and 2.8% (2022) below air-LUSI, so ROLO is 5–8% low on both sides of full Moon. |
| Scattered moonlight (*experiment*) | Krisciunas & Schaefer (1991) fit to Mauna Kea data, with Stellune's own k_V = 0.123 | 65 directions at 15–90° from a 4.4° phase Moon, before the air-LUSI scale and the new multiple scattering: Stellune 0.13 mag fainter, RMS 0.175 mag. The scale alone brightens it by 0.077 mag. KS91 claims 8–23%. Not rerun. |
| Refraction (`refraction.ray`) | US76 analytic layers, adaptive quadrature of −tan Z d ln n | 0.051″ at 542.5 nm, inverse 0.040″. Linear dispersion scaling: 5.25″ at −1°. Observed horizon refraction varies by σ = 0.175° (Sampson et al. 2003): 4 orders of magnitude more. |
| Sunlight inside the air (`sunlight.air`) | The equation of a ray by Runge–Kutta in the smooth column: 15 heights × 26 angles × 5 bands; light kept through a vertical line in air that does not dim | Worst 0.0027 of the light above the air (limit 0.005). Against every height, not only these, it is off by up to 0.011 at 11 to 12 km, at the edge of the shadow: a table of 512 × 512 changes the sky by at most 0.09% in luminance. Kept: 0.9997–1.0000. |
| Direct light at the eye (`light.direct`) | The same rays, each band with its own index, from 0 and 2.6 km, −1° to 90°; [Kasten & Young (1989)](https://doi.org/10.1364/AO.28.004735) | What is left along a ray: worst 0.95% (limit 1%), 0.1% from 5° up. Spreading: 0.09% (0.5%). The whole disc from up to 5 km: 1.2% (2%). Air mass 38.2 at the horizon, within 0.71% of theirs (1%): their fit is to another atmosphere, so the rays are the judge. The first version failed two of these: 5.0% of the disc, read between the heights of the table and with too few rays summed in straight lines, and 0.525% of the spreading, one for all bands. |
| Disc radiometry (`scene.discs`) | Integral of disc radiance cos θ dΩ against direct normal illuminance; near the horizon both also against a disc summed outside the renderer along its own rays | High up, Sun and Moon 0.05% (Sun 6.88% before the storage scale fix, 16,582 clipped values). Sun at 0.9°: 0.1, 0.2 and 1.6% in X, Y and Z (limit 2%). Full Moon at 1.3°: 0.4, 0.4 and 0.2% (limit 4.2%). Two versions failed these limits, which were set before them: the first by 5.0% for the Sun and 7.3% for the Moon, the second by 4.6% for the Moon. There the picture was right, within 0.1% of a disc whose light lies where it is drawn, and the illuminance was not: it took the disc for an even one. The light of the Moon now comes from the middle of its light. How it spreads around that middle is left out: a half Moon at 1.4° is off by 1.2, 0.7 and 2.4% (no limit was set). |
| Dark sky (`sky.dark.paranal`) | [Patat (2003)](https://arxiv.org/abs/astro-ph/0301115), mean dark-time zenith V 21.61 | 10 of 12 monthly nights selected: mean 21.64, RMS 0.15. With the Milky Way from the picture of Gaia EDR3, about 3.5 times too bright, it was 21.52 and 0.18. |
| Starlight (`sky.starlight`) | The sum over all stars of the survey and the map of all fainter sources of Gaia DR4, in Float64 through independent air | Within 5° of the zenith at fields of 100°, 30° and 12°: the Milky Way −0.5, −0.2 and −0.2 %, the pole of the Galaxy +0.2, 0.0 and 0.0 % (limit 2 %); for the eye at 60° −1.3 and +0.7 % (limit 5 %). The first maps failed at the pole by 3.3 and 23.8 %: their rows and columns were blurred apart, which gathers light at a pole of the map. Starlight scattered by dust is not in either side. |
| Adaptation, ground (`eye.adaptation`, `ground.lambert`) | Analytic step response, CIE 191 fixed point, ∫cos θ dΩ = π | 69 steps within 2·10⁻⁴; white ground within 10⁻⁵. The gains follow 69 steps with memory within 10⁻⁶; their half-lives (67 ms, 19.6 s) are measured ([Rinner & Gegenfurtner 2000](https://doi.org/10.1016/S0042-6989(00)00050-X)). The 0.4 s of the luminance is a rendering choice: rod dark adaptation takes 30–50 min ([Lamb & Pugh 2004](https://pubmed.ncbi.nlm.nih.gov/15177205/)). |

The DISORT reference is scalar and plane-parallel. Polarization changes the clear-sky radiance by
much less than model–measurement differences ([Bruneton 2017, §14.4](https://arxiv.org/abs/1612.04336)),
but can exceed 10% near 90° at Rayleigh optical depth ~1 (Mishchenko et al. 1994).

## Regression checks

- `pnpm check:invariants` kept the scene and mask exact for all 15 views. The point pass changed
  with the corrected width. Maximum centroid displacement was 0.004 px and the largest 8-bit page
  channel difference was 2. All 20 searches, 11 panels, 3 relations and 3 taps matched.
- `pnpm check:cycle`: the baseline was re-recorded twice, after the new multiple scattering and after
  the lunar scale; the second moved the moonlit sky by exactly 7.3% and nothing else. Its four
  colour checks fail since `fc3fc4c` made mesopic vision off by default, which `cycle.mts` does not
  set: night scotopic chroma 0.03–0.04 > 0.005, and the full Moon's chroma. `pnpm check:stars` fails
  at HEAD as well (Sirius flux spread 5.4–5.9% > 0.3%; Jupiter 1.5%, Venus 0.45%). Earlier it
  measured 0.06%, 0.05% and 0.04%. Neither failure involves the atmosphere or the Moon. Also run `pnpm check:angular`, `pnpm check:landscape`,
  `pnpm check:gpu` and `pnpm check:site`.
- Decoding format v3 and comparing all 55 original columns byte for byte, including the atlas
  directions reconstructed from the catalogue, gave identical values. The two gzip files shrank
  from 1,075,686 to 631,637 bytes (catalogue 421,140 and atlas 210,497). The older JSON files
  were smaller at roughly 295 kB.

## Cost on this machine

The anisotropic multiple scattering costs about 145 ms of GPU time on Intel Iris Xe each time the place
or atmosphere changes (wall time ≈ 190 ms; the isotropic LUT took 19–26 ms). The finer first order of
2026-12-29 takes 1.13 times as long in SwiftShader and has not been timed on the Iris Xe. It keeps a 33.5 MB
rgba16float density table; the 18 MB of field buffers are freed after the build.
The app gives this work to the GPU in portions, between the frames once there is a sky on screen
([frame cost](frame-cost.md#what-is-prepared-between-the-frames-2026-12-30)): in one submission it was the first work that an
Adreno 610 did not finish in three starts out of three, and its driver ended the device 2.3 to 2.5 s after it. The sky-map pass with a
moving Sun went from 0.97 to 2.37 ms median (p95 4.3 to 7.9 ms). Frames stay at vsync (16.7 ms).

`pnpm check:alloc` measured 2,507 bytes/frame paused, 60,616 running, 83,065 in daylight and
13,503 panning. The paused loop still draws and presents frames, creating WebGPU command encoders,
passes, canvas views and command buffers. The running clock also allocates in ephemeris and
apparent-position calculations. Daylight depends on the number of lunar integrations in the sample.

The meter of the field of view runs only in an eyepiece, every frame. On Intel Iris Xe at 1920 × 1080, scene `eyepiece`
of `checks/scenes.mts`, the meter before (`47eb9cb`) and after (`f8d8b94`) the light on the retina, in turn, twice for 10 s.
The clock of the GPU changed between runs by up to 1.8 times, so the times are compared with the display pass of the same
run, which is the same in both. The meter went from 1.5 to 2.6 times that pass and the whole frame from 4.9 to 6.0 times,
or 23 % more. At the highest clock seen (display 1.08 ms) that is 1.6 → 2.8 ms for the meter and about 5.2 → 6.5 ms for the
frame. All four runs kept a median frame interval of 16.7 ms (p95 up to 17.0 ms). Phones are not measured.

The white of every place, W(t,x), was measured on the same GPU against the version before it (`4fe5e5a`): A/B/A/B of 10 s
after one warm-up run of each, 1920 × 1080, nothing else on the GPU, every frame by timestamps. The clock of the GPU still
changed between runs, so the passes are counted against the sum of those that are the same in both versions. Δ in ms is at
the median clock of the runs.

| Version | Scene | Δ frame | Δ in ms |
| --- | --- | --- | --- |
| `5a284d4`: a second run that reads every pixel again | `eyepiece` | +33 % | 2.4 |
| The frame read once, the map in a buffer | `eyepiece` | +16 % | 1.4 |
| Without the Moon one run for both, the map in a texture | `eyepiece` | +4.4 % | 0.43 |
| Four pixels by one sample | `eyepiece` | **+1.1 %** | **0.10** |
| The same | Moon, 0.6° | +11 % | 1.1 |

`W(t,x): Δgpu eyepiece = 0.10 ms, Δframe = 1.1 %, A/B/A/B`. The GPU took 9.30 and 9.87 ms a frame in A, 9.47 and 8.44 ms in B
(medians; p95 10.0–11.4 and 9.5–11.4 ms), the frame interval was 16.7 ms (p95 16.9 ms) in all four. The sum hides two parts:
the map, its sampling in the display and the longer state of the eye cost 0.48 ms, and reading four pixels by one sample took 0.39 ms off the
meter that was there before. With the Moon in view the colours need a run of their own, because its light does not count in
the exposure: 1.4 ms before the same saving, at the same frame interval. Phones are not measured.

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
