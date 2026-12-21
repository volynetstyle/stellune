# Planets: what is measured

**Rule.** A planet has no colour and no pattern that does not follow from a measurement. No one picks a colour, and
nothing is enhanced. What is not known stays unknown: an even disc is a correct image where no map can be trusted.

The light of a planet is a product of three things, each with its own evidence:

| Factor | What it is | State |
| --- | --- | --- |
| Flux | The V magnitude of the whole disc for its distance, phase and orientation ([Mallama & Hilton 2018](https://arxiv.org/abs/1808.01973)) | Done, `planet.magnitude` |
| Spectrum | Sunlight × the measured reflectance of the disc in 16 bands, and its change with the phase for Venus and Mars | Done, `planet.spectrum`, `planet.phaseColour` |
| Pattern | Relative reflectance over the disc, with a mean of 1 under the light of the moment | Not started. Every disc is even |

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

Nothing here is drawn yet. "Checked" means that the files or the paper were read for this document.

| Planet | Candidate | Checked | Before it can be used |
| --- | --- | --- | --- |
| Jupiter | Hubble OPAL global maps, one per filter, [doi:10.17909/T9G593](https://doi.org/10.17909/T9G593), CC BY 4.0 | Yes: 3600 × 1800, 11 December 2025, 395, 467, 502, 631 and 658 nm in the visible | The files give no unit and point to a README, which states neither I/F nor an error. Take the ratio to the mean of the disc, and the mean from the spectrum |
| Saturn, globe | The same | Yes: maps of 2026 exist | The same |
| Uranus | The same | Yes: 467, 547, 619, 657 and 727 nm, 2026 | Show that the contrast is above the error of the map. Otherwise the disc stays even |
| Neptune | The same | Yes: maps of 2026 exist | The same |
| Saturn, rings | Cassini UVIS and VIMS optical depth, with a model of scattering | No | Find profiles with errors. Until then the light of the rings stays in the globe |
| Mars | MARCI daily maps | No | Calibration in the visible. Dust and clouds need the date |
| Mercury | MESSENGER MDIS, 8 bands, I/F | No | Calibration and phase correction |
| Venus | None in visible light | No | The disc stays even. Its known pattern is ultraviolet |

Not to be used in visible light, whatever the resolution: Mercury's "Enhanced Color", Neptune as published from
Voyager with raised saturation, and the ultraviolet clouds of Venus. JunoCam may give fine detail for Jupiter only as a
residual around OPAL, never a colour.

**Time.** A map is valid on its date. Clouds drift with the winds and storms fade, so a map from another year is a
likeness of the planet, not its state. The interface must say which date it shows. Mercury's surface does not have
this limit.

## Known gaps

- **Only Venus and Mars change colour with the phase.** For Mercury the 2017 paper takes one phase function for all
  bands. The giants are never seen beyond 12°.
- **The red of Venus in 1963–64 was brighter** by about 0.15 mag at 626 nm against V than its albedos here. That is
  its colour at every phase, not the change with phase, and it is not resolved.
- **The colour of Saturn's rings is left out.** Their light is in the magnitude and takes the spectrum of the globe.
  The same paper gives the effect of the rings' tilt in each band.
- **The rotation and seasons of Mars** change its brightness by up to 0.3 mag in I. Only the mean is used.
- **The spectra of the giants are from 1995.** Their seasons since then are not followed.
- **The discs are Lambertian.** The limb darkening of the giants differs from that and depends on the wavelength.
