# Planets: what is measured

**Rule.** A planet has no colour and no pattern that does not follow from a measurement. No one picks a colour, and
nothing is enhanced. What is not known stays unknown: an even disc is a correct image where no map can be trusted.

The light of a planet is a product of three things, each with its own evidence:

| Factor | What it is | State |
| --- | --- | --- |
| Flux | The V magnitude of the whole disc for its distance, phase and orientation ([Mallama & Hilton 2018](https://arxiv.org/abs/1808.01973)) | Done, `planet.magnitude` |
| Spectrum | Sunlight × the measured reflectance of the disc in 16 bands, and its change with the phase for Venus and Mars | Done, `planet.spectrum`, `planet.phaseColour` |
| Pattern | Relative reflectance over the disc, with a mean of 1 under the light of the moment | Done for Mars, Jupiter, Saturn, Uranus and Neptune, `display.planet.image`. Mercury and Venus are even |

The integral of a disc is its magnitude, whatever the spectrum or the pattern. A pattern may only move light over the
disc. The atmosphere, the seeing, the zoom and the eye come after, and none of them knows that it is looking at a planet.

## Spectra

[tools/build-planets.mts](../tools/build-planets.mts) writes [planetData.ts](../src/physics/planetData.ts). The
"moved" column is the change in chromaticity, Δu′v′, against the sunlight with a slope that was drawn before. Its
B−V values were credited to a table in which they could not be found.

| Planet | Source | Conditions | Moved |
| --- | --- | --- | --- |
| Mercury | Photometry of the disc in 12 passbands, [Mallama et al. (2017)](https://arxiv.org/abs/1609.05048), table 7 | Geometric albedo. One phase function for all bands: the paper assumes it | 0.002 |
| Venus | The same | Geometric albedo. The I passband is uncertain, as the paper says | 0.008 |
| Mars | The same | Geometric albedo, a mean over rotation and seasons | 0.003 |
| Jupiter | Spectrum 300–1050 nm, [Karkoschka (1998)](https://atmos.nmsu.edu/pdsd/archive/data/eso-jsnu-spectrophotometer-4-v20/gbat_0001/), NASA PDS | July 1995, phase 6.8° | 0.006 |
| Saturn | The same | July 1995, phase 5.7°, rings edge on: the globe alone | 0.007 |
| Uranus | The same | July 1995 | 0.017 |
| Neptune | The same | July 1995 | 0.017 |

Karkoschka gives 4 % absolute and 2 % relative accuracy. Only the shape is used here.

The giants need the spectrum: methane bands fall between the passbands. Compared with the 12 passbands their
chromaticity agrees within 0.002 (Jupiter, Neptune), 0.004 (Uranus) and 0.006 (Saturn). This is not a fully
independent test, because the paper fills some gaps of its photometry from the same spectra. For Mercury, Venus and
Mars there is no second source of the whole disc, and the test covers only the tabulation.

Refused as a source of the spectrum:

- **Mars in the library of [Payne et al. (2025)](https://doi.org/10.5281/zenodo.17470005).** It is a simulation.
- **Venus in the same library.** A strip near the equator seen by MESSENGER, with a fitted continuum. In B it is 20 %
  below the photometry of the disc.
- **Its giants.** They are Karkoschka's spectra again, so they confirm nothing.

## Colour and phase

The [2017 paper](https://arxiv.org/abs/1609.05048) gives the magnitudes of Venus (table A-2.2, 0–165°) and Mars
(table A-4.2, up to about 50°) as polynomials of the phase angle in U, B, V, R and I. Those in V are the ones that
already set the magnitude. The difference of the others from V changes the 16 bands, on straight lines between the
effective wavelengths, which is how the paper makes its own Sloan coefficients. V itself does not move.

| Planet | Phase | Δu′v′ from phase 0 | Direction |
| --- | ---: | ---: | --- |
| Venus | 45° | 0.005 | Yellower |
| Venus | 118° | 0.002 | Bluer than at 45° |
| Venus | 165° | 0.005 | Bluer than at full phase |
| Mars | 25° | 0.004 | Redder |
| Mars | 47° | 0.006 | Redder |

Compared with other observations (change of m − V in magnitudes). The paper says that the polynomials of Venus come from
SOHO and ground-based observations of its authors' study of 2006. It names Irvine's work only among earlier photometry:

| Planet, phases | Band | Seen | Drawn | A colour that stays |
| --- | --- | ---: | ---: | ---: |
| Venus, 44–50° → 115–118°, [Irvine et al. (1968)](https://ntrs.nasa.gov/citations/19680017132) | 415 nm | −0.248 | −0.109 | 0 |
| | B | −0.066 | −0.109 | 0 |
| | 457 nm | −0.106 | −0.089 | 0 |
| | 501 nm | −0.060 | −0.046 | 0 |
| Mars, 10° → 40°, [Young (1974)](https://doi.org/10.1017/S0074180900025493) | B | +0.064 to +0.084 | +0.079 | 0 |

The limits were set with these residuals known, so they guard the result and do not predict it. Young's observations may
be among the many that the polynomials of Mars were fitted to; the reduction is a separate one.

What these comparisons do not support:

- **Venus below B.** The paper had no measurement in U and took the polynomial of B. Venus changed there twice as much.
  These bands weigh little in what the eye sees.
- **Venus in R and I.** Irvine has no red bands beyond 50°. The authors call their I uncertain.
- **Mars in R and I.** From 15° to 45° the paper has Mars fade 0.05 mag less in R than in V.
  [Irvine & Higdon's report](https://ntrs.nasa.gov/citations/19700009353) has it fade 0.06 mag more at 626 nm, a value it
  calls rather large itself, and as much as in V at 730 nm. The paper is followed, since it rests on the longer series
  (1954–2006). The reddening of Mars is certain in B − V only.

## Patterns

A map holds what each place reflects, relative to the mean of the disc, as X, Y and Z under sunlight. It holds no light: the
phase, the darkening toward the limb, the shadows of the rings and the seeing are made for the moment that is shown
(`src/physics/planetSurface.ts`, `src/render/shaders/mapped.wgsl`). The maps are built by `pnpm data:planet-maps`
(`tools/build-planet-maps.mts`), which checks its sources by SHA-256 (`tools/data/planet-sources.json`).

| Planet | Source | Day | State |
| --- | --- | --- | --- |
| Jupiter | Hubble OPAL global maps, one per filter, [doi:10.17909/T9G593](https://doi.org/10.17909/T9G593), CC BY 4.0 | 11 December 2025 | Drawn |
| Saturn, globe | The same | 14 September 2026 | Drawn |
| Uranus | The same | 19 October 2026 | Drawn, as zones: nothing along a parallel is above the error of the map |
| Neptune | The same | 31 August 2026 | Drawn |
| Saturn, rings | Optical depth from a star seen through them by [Cassini UVIS](https://pds-rings.seti.org/cassini/uvis/) (β Centauri, 18 August 2008), albedo from Hubble's images of 6 June 2018 | | Drawn |
| Mars | [Bolometric albedo](https://astrogeology.usgs.gov/search/map/mars_mgs_tes_global_bolometric_albedo_map_7410m) of MGS TES, coloured by the measured colour of its bright and dark places ([Hubble WFPC2, PDS HST-M-WFPC2-3-V1.0](https://pds-geosciences.wustl.edu/mars/hst-m-wfpc2-3-v1/hstm_0001/catalog/dataset.cat)) | | Drawn |
| Mercury | MESSENGER MDIS, 8 bands, I/F | | Even. Its contrast is real, and its calibration and phase correction were not checked |
| Venus | None in visible light | | Even. Its known pattern is ultraviolet |

**How the giants are made.** A Hubble map gives counts without a unit. Only its ratio to its own mean over the disc is used,
filter by filter, and the mean is that of the spectrum above. The filters are joined to 16 bands on straight lines between their
wavelengths, weighted by sunlight and the observer. Edges of the images, moons and their shadows are cleared; what no image
saw is filled along the parallel.

**How Mars is made.** The TES map is one number per place, 0.3 to 2.9 µm. In Hubble's images of April and May 1999, reduced to I/F
by their authors, the reflectance in each of four filters follows it (correlation 0.86 to 0.93). The line that it follows
is what turns the number into a colour: bright soil is 1.2 times as bright as dark at 409 nm and 1.85 times at 673 nm.
The albedo map is cut off at 0.32, so that ice and the brightest deserts share a value there. Ice takes its own measured
colour only near the poles.

**The law of reflection.** μ₀ · ((μ₀ + μ) / 2)^(2k − 2), μ₀ and μ being the cosines of the Sun and the observer: Minnaert's law
at opposition, finite at every limb, the same when the two change places. k is measured in each filter (OPAL's own, or fitted to
Hubble's Mars) and differs between the channels, so that a limb has its own colour. These exponents were fitted to places seen at
mean cosines above about 0.25. Nearer the limb the colour stays as it is there and only the light goes on.

**The rings.** One scattering in a flat layer: the depth is Cassini's, the albedo times the phase function is what Hubble measured
at 2.11° of phase, and its rise toward opposition follows from the magnitudes of Saturn with open rings. They take
sunlight from the globe and the globe from them, and are seen from their dark side as well.

**Shown at every size.** Below a radius of 2 pixels a disc is even, from 4 on it has its map. The change between them moves light and adds
none: a planet keeps its magnitude. The images are compared with an observer who follows each ray in double precision
(`pnpm check:planet-maps`): the mean error over the disc is 0.5 to 2 %, 2.5 % where the rings of Saturn are thinner than a pixel.

**Refused.**

- The Viking colour mosaic of Mars: its violet has the same mean everywhere, over bright and dark ground alike. It was levelled for looks.
- The HRSC colour mosaics of Mars, for their licence.
- Mercury's "Enhanced Color", Neptune as published from Voyager with raised saturation, the ultraviolet clouds of Venus.
- JunoCam may give fine detail for Jupiter only as a residual around OPAL, never a colour.

**Time.** A map is valid on its date. Clouds drift with the winds and storms fade, so a map from another year is a
likeness of the planet, not its state. The card of the planet says which day it shows.

## Known gaps

- **Only Venus and Mars change colour with the phase.** For Mercury the 2017 paper takes one phase function for all
  bands. The giants are never seen beyond 12°.
- **The red of Venus in 1963–64 was brighter** by about 0.15 mag at 626 nm against V than its albedos here. That is
  its colour at every phase, not the change with phase, and it is not resolved.
- **What of Saturn's magnitude is the globe's** follows from the reflectance of its disc and from the light of the rings, both
  measured. The effect of the rings' tilt on the colour of the whole, which the 2017 paper gives by band, is not compared yet.
- **The rotation and seasons of Mars** change its brightness by up to 0.3 mag in I. Only the mean is used.
- **The spectra of the giants are from 1995.** Their seasons since then are not followed.
- **The even discs of Mercury and Venus are Lambertian.** So is any planet's below a radius of 2 pixels.
- **No clouds move.** A map stands for its day, and the card of the planet names it. Of Jupiter only the Great Red Spot is brought to
  its place at the moment shown (`src/astro/redSpot.ts`, positions of 1996–2026): the whole map turns with it, and
  winds at other latitudes are left out.
- **Saturn north of about 75° N and from 2° to 15° N** was not seen in 2026, the latter behind the rings. Both are filled from
  the latitudes beside them.
- **The ice of Mars is that of one season**, northern spring and summer. Neither the seasons of the caps nor dust nor clouds are drawn.
- **The moons of the planets cast no shadows** on them.
