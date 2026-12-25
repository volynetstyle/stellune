# Stellune Observation Oracle v0

A catalogue name has no computational meaning here. One physical scene supplies spectral light and
ordered transfer layers for every camera. Changing the detector may change the samples, never the
emitter. Two representations are interchangeable only over the queries where their measured
difference stays within the frozen budget.

## Q2237+0305

Run `pnpm check:lens` or open the following query on the planetarium.

    ?look=Einstein%20Cross&t=2026-09-01T00:00:00Z&lat=0&lon=0&h=0&rate=0&terrain=0&labels=0&fov=0.05&seeing=0&psf=0.12

The camera samples one fixed source behind a singular isothermal ellipsoid. The axis ratio and
orientation follow [Wertz et al., tables 7–8](https://orbi.uliege.be/bitstream/2268/183677/1/MNRAS-2014-Wertz-428-39.pdf#page=9).
The strength and source position fit the CASTLES offsets. The 16 mas check measures fit residuals.
An independent finite difference checks the absolute inverse Jacobian. The relative Fermat delays
assume a time-delay distance of 180 Mpc. The source is steady, with assumed unlensed V=19.5.
There is no microlensing or differential dust model. Both spectra use tilted solar templates.

At scene load, `src/astro/scene.ts` solves the lens once and multiplies the source spectrum by each
image's absolute magnification. The renderer receives only ICRS directions, spectra and intrinsic
widths. The relative delays have no effect on this steady source.

The V≈15 foreground component uses a circular Moffat profile (β=3) with the
[4.1″ bulge half-light radius](https://www.aanda.org/articles/aa/pdf/2002/36/aah3461.pdf#page=5).
This approximates the whole galaxy by its bulge. Intrinsic, instrumental and atmospheric FWHM
combine in quadrature before the common 1.6 pixel sampling floor. Both URL widths are in arcseconds.
Zero seeing removes seeing and scintillation while retaining atmospheric transmission and refraction.
At 1080 rows the linear points target must resolve four peaks, one at 2″ seeing and one at 0.5°
FOV. The two zero-seeing apertures must agree in integrated Y within 2%.

Run `pnpm check:oracle` for the CPU witnesses, contract freeze, production WGSL probes and integrated
WebGPU sprites. `pnpm test` includes the CPU suite. `pnpm check:physics` also runs the existing
atmosphere, Moon, angular, asset and photometry checks. No survey download or new application pass
is required. Production code does not import these references.

## What is measured

[Stellarium's module inventory](https://stellarium.org/doc/25.0/scripting.html) motivates the
range of cases. Its images supply no reference values. The reference distinguishes three boundaries.

1. **Input.** A [measurement](measurement.ts) needs a source, epoch, frame, units, full band
   coverage, known angular response and per-cell uncertainties. The adapter accepts calibrated
   local fields only. A [HiPS](https://ivoa.net/documents/HiPS/index.html) tile gives access to
   samples. It cannot establish their calibration. Missing channels stay unknown. A single Hα
   map and a radio image of M87* are rejected at this visible-light boundary. Source blur remains
   in the data. Uncertainties are validated, with no statistical propagation or deconvolution.
2. **Light.** [The reference](observation.ts) stores 16 band means from 380 to 780 nm. Per band,
   dμ = L dΩ + Σ F δ. A point contributes irradiance F in W m⁻² nm⁻¹, a cell contributes L times
   its solid angle. Local coordinates are longitude and sine of latitude, so dΩ = dx dy.
   Layers run from far to near. Each displaces incoming elements, applies
   [exp(−τ)](https://pbr-book.org/4ed/Volume_Scattering/Transmittance), then adds its own
   emission. Combine coplanar inputs explicitly. A scattering kernel integrates both parts of μ.
   A [reflecting surface](https://pbr-book.org/4ed/Radiometry,_Spectra,_and_Color/Surface_Reflection)
   includes the incident cosine in that kernel.
3. **Detector.** Box pixels integrate cell overlaps exactly in this chart, following the
   [surface brightness convention](https://reproject.readthedocs.io/en/stable/celestial.html).
   The optional [Moffat response](https://photutils.readthedocs.io/en/stable/api/photutils.psf.MoffatPRF.html)
   integrates β = 3 over the pixel by Simpson quadrature and over each source cell by composite
   Gauss quadrature. Light beyond the frame is lost. The linear result is interleaved by pixel,
   then band. `xyzv` uses CIE weights already integrated over each band. `expose` instead sums
   F Δλ Δt A R λ/(hc) for [expected detector counts](https://ssb.stsci.edu/cdbs/perigee/jyounger/Instrument_Handbooks_Cycle17/WFC3/wfc3_ihb.pdf#page=155).
   It integrates piecewise-linear light curves exactly per interval and samples changing geometry
   at interval midpoints. The scene receives time and observer position only. Aperture, field,
   resolution, PSF, shutter partition and response belong to the query. Perception follows this boundary.

## Evidence and limits

The [witnesses](../tests/observation.test.ts) are controlled experiments. An object name describes
the phenomenon under test. Synthetic spectra, trajectories, masks and profiles are deliberately
simple enough for analytic answers. They do not constitute catalogue entries or calibrated models
of those objects.

| Cases | Independent comparison or counterexample |
| --- | --- |
| O01–02 | One photon, spectral response, magnitude scale, Moffat encircled flux, detector clipping and binary separation. [Production sprites](../checks/stars.mts) include Vega at two resolutions. |
| O03–05 | Retile a field into 256 cells, split it across non-aligned pixels, move dust across the foreground, sum 100,000 points. A smaller distribution tests PSF equivalence and the scale at which it breaks. |
| O06–07 | Integrate synthetic periodic and transient curves, including a pulse shorter than a frame, negative epochs and 2 vs 200 intervals. The [Crab period](https://science.nasa.gov/asset/webb/infrared-universe-the-crab-nebula/) supplies the time scale. |
| O08 | One variable emitter, four images, absolute Jacobian gains, relative path delays and independent foreground. |
| O09, O17 | Use the local DE440s ephemeris and [NASA's Dallas maximum](https://science.nasa.gov/eclipses/future-eclipses/eclipse-2024/where-when/) on 2024-04-08. Compare a uniform solar disc behind a moving lunar mask to analytic circle overlap at two sites. The existing [angular check](../checks/angular.mts) tests actual GPU limbs. |
| O10–14 | Reverse a translucent ring and disc, move a scattering tail, vary a Lambert reflector with site and time, integrate a streak by residence time, and test a phase function illuminated by a mixed measure. |
| O15–18 | Longitude seam, double counting, shared shift and extinction, local emission between atmospheric layers. The GPU beam check separately integrates the direct slant column for Jupiter and Venus. |

[The lens fixture](lens.ts) uses a [singular isothermal sphere with external shear](https://academic.oup.com/mnras/article/443/1/328/1496242)
and an on-axis point source. It solves for image positions, uses the reciprocal absolute Jacobian
determinant for flux, and evaluates the light curve at each
[Fermat delay](https://galaxiesbook.org/chapters/III-04.-Gravitational-Lensing_2-The-lensing-and-Fermat-potentials.html).
Extended emission instead samples the source plane at each image direction, conserving
[surface brightness](https://academic.oup.com/mnras/article/399/1/2/1084919). The ring area, two-image
flux ratio and symmetric four-image case have closed forms. This models the multiplicity of the
[Einstein Cross](https://science.nasa.gov/asset/hubble/the-gravitational-lens-g2237-0305/), without fitting its astrometry.

M31, combined Crab, an Einstein ring, a double quasar, an eclipsing binary and a transit use the same
operations. A separate experiment removes the point, cell, displacement, attenuation, scattering
and time average one at a time. Each removal must break the analytic detector vector by over 1%.
This establishes sensitivity for the sampled queries. It cannot prove global minimality.

The [frozen budgets](semantics.ts) distinguish arithmetic, finite PSF and geometry residuals
(`observation.linear`) from absolute GPU beam error (`observation.beam`). The latter compares every
XYZV channel after dividing out the storage scale and exposure. It shares the incident spectrum,
apparent direction, density samples and extinction coefficients with Stellune. Shell quadrature
replaces the shader lookup. This catches uniform gain errors invisible to a spread-only check.

The reference assumes a local equal-area chart, achromatic displacements, a detector-plane PSF and
a small-angle lens. Refine field cells across varying masks and shifts, and time intervals across
motion. No arbitrary all-sky PSF, polarization, instrument noise, general caustic solver or
three-dimensional multiple scattering is inferred from these fixtures. The production atmospheric
solver retains its [separate validation](validation.md).

## Frozen boundaries

**Distance orders screens only.** Flux already includes geometric dilution at the observer.
Radiance is constant along a vacuum ray. Applying another inverse square would count distance twice.

**A shift pushes a measure forward at fixed weight and fixed cell area.** It cannot magnify.
A lens pulls radiance back from the source plane, or maps a point to images with Jacobian gains.
The frozen Moffat values use the analytic rectangle integral evaluated in double precision.
They check the CPU Simpson reference separately from its comparison to WGSL.

**The beam is an absolute differential reference within one model.** The shared density profile,
band coefficients and site column prevent this comparison from validating the physical atmosphere
against measurements. The observational comparisons in validation.md address that separate question.

## Production scene

The [scene compiler](../src/astro/scene.ts) supplies three lists. Points carry spectral irradiance
and intrinsic width. A field multiplies a scalar equal-area grid by a radiance spectrum. A screen
multiplies a radial profile by an optical depth spectrum. The GPU stores grids and profiles once.

Fields add in front of the screened Galactic background. Screens affect only that background.
Overlapping screens multiply their pixel-averaged transmissions, an approximation when both
vary within the same pixel. The current scene has one screen. The independent Float64 reference
also covers more general distance ordering and time dependence.

## First production screen

Open `/sky/?look=B%2068&t=2026-06-14T00:00:00Z&lat=-24&lon=0&fov=0.2&rate=0`.
The [screen data](../src/physics/extinction.ts) use the [SIMBAD centre](https://simbad.cds.unistra.fr/simbad/sim-basic?Ident=Barnard+68)
and [published fit](https://arxiv.org/abs/1910.09121). The radial profile approximates the cloud
with a truncated isothermal sphere. Integrate m′ = ξ²ρ and (ln ρ)′ = −m/ξ² from unit central
density to ξ = 6.9 in steps of 0.0001, then integrate ρ along parallel chords. Scale the central
column to 30 visual magnitudes and use [CCM89](https://dust-extinction.readthedocs.io/en/v0.6/_modules/dust_extinction/dust_extinction.html)
at band centres with assumed R_V = 3.1. This loses asymmetry and local variations. No measured
2D extinction raster or cloud-specific extinction law is supplied.

The scene shader resolves this profile in Galactic coordinates before atmospheric transfer.
A coarser Gaia mip estimates the incident background inside the cloud. It cannot separate nearby
diffuse light from distant emission, so the contrast is approximate. Each pixel averages the
spectral deficit over its footprint, clipping integration to the screen bounds and retaining
the full pixel area in the denominator. A pixel smaller than a third of the radius takes a grid of
points. A larger one takes 60 rings, each with the exact area that the pixel has of it.
Catalogue stellar magnitudes already include intervening dust. The screen leaves these, zodiacal
light and local atmospheric emission alone. No object-specific pass or network request is involved. `pnpm check:assets` differences the linear scene with the
Galactic contribution on and off both inside and outside the screen.

`observation.deficit` checks the production WGSL with unit incident radiance against a radial
Float64 integral in all 16 bands. Six FOV and resolution pairs each use three offsets. Where a
pixel is wider than a quarter of the radius, each pixel is also compared with its own integral. This
isolates conservation from background gradients, atmospheric transfer and half-float rounding.
A second readback at 24° compares the actual scene with the optical depth set to zero. The local
footprint approximates projection derivatives by an equal-area rectangle and neglects differential
refraction. A deficit below one HDR rounding step can vanish from the stored image.

## First additive field

Open `/sky/?t=2026-08-12T22:00:00Z&lat=45&lon=0&look=NGC%207000&fov=4&rate=0`.
The North America Nebula region uses [Finkbeiner (2003), v1.1](https://lambda.gsfc.nasa.gov/product/foreground/fg_halpha_info.html)
from NASA LAMBDA, combining WHAM, VTSS and SHASSA. Download the
[6′ FWHM Galactic NESTED map](https://lambda.gsfc.nasa.gov/data/foregrounds/fink_halpha/Halpha_fwhm06_1024.fits)
and run `node --experimental-strip-types tools/build-line.mts path/to/Halpha_fwhm06_1024.fits`.
The builder checks the FITS digest and resamples 8 × 8 directions per cell in longitude and sin(latitude).

The 64 × 64 grid covers about four degrees. It stores positive Hα excess above the median
of the 28–32 cell annulus, tapered from 25 to 31 cells and rounded to 0.1 R. This estimate includes
neighbouring emission. The background choice, clipping, survey errors and possible overlap with
broadband Galactic light limit absolute accuracy. No per-pixel mask or error propagation is applied.

One Rayleigh supplies 10¹⁰/(4π) photons per square metre per second per steradian.
Multiply by hc/λ at 656.28 nm and divide by 25 nm for the mean contribution to band 11.
Only that additive term enters the existing space spectrum. Other lines and the continuum remain
unknown. The existing 16-band CIE and atmospheric weights approximate the response to the narrow line.

The shader integrates a separable triangular kernel over an equal-area square approximation
to each pixel. The small grid needs no mip chain. `observation.line` checks its GPU integral against
the source photon sum at different grid spacings and offsets. The scene readback also compares
the same view with the measured line enabled and zeroed. Neither check validates the sky subtraction.

### DEV emission probe

Open `/sky/?probe=emission&gain=1000&t=2026-08-12T22:00:00Z&lat=45&lon=0&look=NGC%207000&fov=4&rate=0`.
Use A for the normal view, B to remove all emission fields and D for the isolated difference.
Click the mode button to cycle or set `mode=A`, `mode=B` or `mode=D` in the URL.
The label canvas stays hidden. D factors out the common background before half-float storage,
retaining atmospheric transmission, refraction, lunar and terrain coverage. It displays ΔY in
grayscale with white at 0.003 cd/m² divided by gain. Adaptation, stars and glare are bypassed.
The outer circular taper belongs to the cutout. It is not a measured nebular boundary.

### Independent position and survey audit

Run `uv run --with astropy==8.0.3 --with astropy-healpix==2.0.1 python tools/check-line.py Halpha_fwhm06_1024.fits Halpha_mask_fwhm06_1024.fits`
with the [NASA LAMBDA map and mask](https://lambda.gsfc.nasa.gov/product/foreground/fg_halpha_get.html).
Astropy FITS decoding, Galactic CEA WCS and NESTED indexing reproduce all 4096 cell
intensities within 0.05 R. The displayed text raster is the raw resampled survey before
background subtraction and taper. Diagonal bands are already present there.
Within a one-degree radius 56.33% of the quadrature samples have both STAR and SATUR set
(star removal and saturation nearby in the continuum exposure). These flags warrant caution.
They do not uniquely identify the cause of individual bands. No inpainting is applied.

Seven ICRS directions frozen from that WCS exercise the catalogue's apparent direction
and the production shader's inverse mapping in `check:assets`. At the June 2026 check epoch
the worst residual fell from 17.66″ to 2.07″ after inverse aberration and to 0.0305″ after
using a local longitude expansion. This verifies registration with the supplied survey grid,
independently of its six-arcminute beam and absolute pointing accuracy.
