# Planets: what is measured

**Rule.** A planet has no colour and no pattern that does not follow from a measurement. No one picks a colour, and
nothing is enhanced. What is not known stays unknown: an even disc is a correct image where no map can be trusted.

The light of a planet is a product of three things, each with its own evidence:

| Factor | What it is | State |
| --- | --- | --- |
| Flux | The V magnitude of the whole disc for its distance, phase and orientation ([Mallama & Hilton 2018](https://arxiv.org/abs/1808.01973)) | Done, `planet.magnitude` |
| Spectrum | Sunlight × the measured reflectance of the disc in 16 bands | Done, `planet.spectrum` |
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

- **Colour does not follow the phase.** The 2017 paper has separate phase functions in B, V, R and I for Venus and
  Mars, so this can be taken from measurements. It is the next step, before any pattern.
- **The colour of Saturn's rings is left out.** Their light is in the magnitude and takes the spectrum of the globe.
  The same paper gives the effect of the rings' tilt in each band.
- **The rotation and seasons of Mars** change its brightness by up to 0.3 mag in I. Only the mean is used.
- **The spectra of the giants are from 1995.** Their seasons since then are not followed.
- **The discs are Lambertian.** The limb darkening of the giants differs from that and depends on the wavelength.
