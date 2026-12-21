# What changes the colour of the Moon

Question: which physical factors change the colour of the Moon seen from the ground by an amount the renderer can show,
and which atmosphere they belong to. It was prompted by a proposal (2026-12-21) to fit an "atmosphere oracle" (ERA5 and
MERRA-2 climatology at the sub-lunar point, zonal mean, no clouds) as Chebyshev coefficients on the Moon's ephemeris
records.

Observable: CIE 1976 u′v′ of the direct moonlight at the entrance of the eye, before any adaptation. Screening
threshold: Δu′v′ 0.004. It is borrowed from the budget of `eye.colour` (spec/semantics.ts), but it is not this
observable's tolerance: `eye.colour` is the displayed colour, after the cone response, CAT02 and the display mapping.
This observable has no contract of its own yet (see Next questions). Full tables: [out/report.md](out/report.md).

Run: `sh lab/moon-colour/fetch.sh`, then `lab/.venv/Scripts/python -I lab/moon-colour/experiment.py` (about 2 min on
one core).

## Factors

Above the atmosphere:

| Factor | Effect | In Stellune |
|---|---|---|
| Lunar reflectance, red slope (ROLO) | sets the colour itself | yes, `moon.ts` |
| Phase angle 7° → 90° (ROLO phase reddening) | Δu′v′ 0.005 | yes |
| Waxing vs waning, libration | 0.0002; ROLO's libration term is grey | yes |
| Earthshine on the dark side: Earth's colour, its clouds and which hemisphere faces the Moon | not measured here | constant Earth albedo |
| Lunar eclipse: Earth's limb at the terminator (refraction, Rayleigh, ozone rim, volcanic aerosol) | the whole colour | no |

Along the path (E1, one factor at a time over its real range, near-full Moon):

| Factor (range) | 90° | 30° | 10° | 5° | In Stellune |
|---|---|---|---|---|---|
| Elevation itself (zenith → e) | — | 0.0075 | 0.032 | 0.059 | yes |
| Aerosol depth τ550 (0.008 → 0.70, AERONET p5–p95) | **0.014** | **0.026** | **0.066** | **0.12** | one constant, `?aod` |
| Site altitude 0 → 3.4 km | 0.0028 | 0.0053 | 0.012 | 0.019 | yes |
| Ångström exponent (0.12 → 1.82) | 0.0020 | 0.0038 | 0.0095 | 0.017 | one constant |
| NO₂ (0 → 4 DU, polluted day) | 0.0024 | 0.0043 | 0.0093 | 0.014 | **no** |
| Ozone (250 → 450 DU) | 0.0011 | 0.0021 | 0.0043 | 0.0049 | one constant, `?ozone` |
| Surface pressure (990 → 1035 hPa) | 0.0004 | 0.0007 | 0.0015 | 0.0023 | constant |
| Water vapour (0 → 3.3 cm) | 0.0005 | 0.0008 | 0.0014 | 0.0017 | no |
| Aerosol scale height (1.2 → 3 km) | 0 | 0 | 0.0001 | 0.0004 | constant |
| O₂ A and B bands | 0.0001 | 0.0001 | 0.0003 | 0.0005 | no |

In front of the Moon, and in the eye (not measured here):

- The sky between the observer and the Moon adds its radiance: by day and at twilight this turns the Moon blue-white.
  Stellune renders it.
- Thin cloud and cirrus scatter almost greyly (large particles, Ångström ≈ 0): they dim the Moon and add coronae and
  halos, and change its colour mainly through the state of the eye.
- Adaptation and mesopic vision make the Moon look white or bluish although its light is reddish. That is the
  `eye.*` layer's job, not the world's.

## Findings

1. **Aerosol is the first factor, and it is weather.** Over its real range it moves the colour by 3.5× the threshold at
   the zenith and by 16× at 10°. NO₂, the Ångström exponent and site altitude follow it, and pass the threshold
   below about 30°. Ozone reaches the threshold only between 10° and 5°. Water vapour, O₂, surface pressure and the aerosol's
   height stay below it everywhere above 2°.

2. **A climatology at the right place buys little.** E2 renders 21 000 real clear days at six sites, each with its
   own aerosol and water vapour (and the site's 2019 ozone and NO₂ columns, the same in the real day and in every
   representation, so the gases add no error here). A monthly median of 2012–2025 per site is compared with the site's annual median and
   with the renderer's constant. The day-to-day spread is as large as the error of every static representation. At
   10° in Kyiv the median error goes 0.0066 (constant) → 0.0059 (monthly); at GSFC 0.0048 → 0.0041. At Beijing the
   share of days within the threshold even falls (24 % → 9 %), because the clean constant is right on its clean days. For
   the Moon's colour the weather is the signal, and smoothing it away keeps the error.

3. **The sub-lunar point is not on the light path.** The ray to the Moon leaves the 2 km boundary layer within 51 km of
   the observer and the troposphere within 230 km, even at 2° (E3). The sub-lunar point is 3 300 km away at 60° and
   9 700 km at 2°. Its latitude is the Moon's declination, never beyond ±28.6°, so for Kyiv (50° N) it never lies at
   the observer's latitude. Drawing one site's real days with another site's monthly medians and gas columns costs 0.006–0.03 at 10°,
   more than the renderer's constant does (E2, last table). A(t) on the Moon's worldline is a property of the Moon's
   geometry, not of the observer's air.

4. **Where an atmosphere tied to the Moon's geometry is the right physics:** earthshine (the day side of Earth seen
   from the Moon, centred on the sub-lunar point; it needs clouds and longitude, which the proposed v0 leaves out),
   and lunar eclipses (the ring of Earth's limb at the terminator, not the sub-lunar point). Both are open questions
   here.

5. **The 16-band atmosphere representation adds ≤ 0.002 Δu′v′ over the tested real atmospheres** (every real day at
   5°, worst at Beijing with its high aerosol and NO₂ columns): band means of exp(−τ·m) against the same light on a
   1 nm grid. Water and O₂ enter as band-mean transmission. This is not an independent 1 nm oracle of the whole
   chain: the 1 nm side takes the solar spectrum and the ozone cross section as the renderer's band constants, so it
   tests only the varying atmosphere within the current spectral basis. The basis itself is checked against ASTM G173
   and CIE by `spectrum.bands`.

## Decisions (2026-12-21)

- No atmosphere polynomial along the Moon's worldline for the direct colour of the Moon: it would fit a function that
  is not on the light path (finding 3), and at the right place a smooth climatology keeps the error (finding 2).
- `?aod` stays the explicit parameter of the unknown weather.
- Water vapour and O₂ are closed for colour.
- NO₂ is not added on E1 alone. It waits for question 4 below: it becomes a fourth constituent, by place like ozone,
  only if it still passes a perceptual requirement after the eye.
- The worldline idea moves to where it belongs geometrically: earthshine and lunar eclipses (questions 1 and 2).

## Method and sources

- The renderer's own constants, read from `src/physics/spectralData.ts` and `moon.ts`: band solar spectrum (ASTM G-173),
  Bremen ozone cross sections, ROLO 311g with the air-LUSI scale, and `CLEAR_SKY`. Also the CIE 1931 table in
  `tools/data` (checksum verified). The Bodhaine Rayleigh port reproduces the band means within 2·10⁻⁵.
- Water vapour and O₂: Bird & Riordan (1984), [NREL TR-2436](https://www.nrel.gov/docs/legosti/old/2436.pdf),
  SPCTRL2 coefficients as [pvlib](https://pvlib-python.readthedocs.io/en/stable/_modules/pvlib/spectrum/spectrl2.html)
  holds them, with the report's saturating band laws. The table is coarse, one point per band, and its O₂ B band is
  far wider than the real one, so these numbers are upper bounds.
- NO₂: Vandaele et al. (1996), 294 K, from the
  [MPI-Mainz UV/VIS Spectral Atlas](https://www.uv-vis-spectral-atlas-mainz.org/).
- Real atmospheres: [AERONET](https://aeronet.gsfc.nasa.gov/print_web_data_help_v3.html) version 3, Level 2.0 daily
  means for 2012–2025 (AOD, Ångström, precipitable water) at Kyiv, GSFC, Beijing-CAMS, Izaña, Mauna Loa and
  Tamanrasset. Ozone and NO₂: AERONET's own OMI-based columns over ten days of each month of 2019, used as 2019 monthly
  representative columns, not a multi-year climatology. τ550 is interpolated between
  500 and 675 nm (or 440 and 675). Checksums are in `sources.sha256`.
- Airmass: a straight chord through each constituent's profile in a spherical shell, at the apparent elevation, as
  `src/physics/airpath.ts` does.

## Limits

- AERONET measures by day, in cloud-free sky. Night-time aerosol (AERONET lunar photometry) may differ, and cloudy
  nights are not in the sample.
- Ozone and NO₂ are one year's monthly columns (2019), not a climatology. Their daily swings (ozone ±10–20 %, NO₂
  episodes several times the mean) are covered only by E1's ranges. If NO₂ goes to production, take its multi-year
  distribution first.
- The threshold is a screen, not a contract: this observable has no requirement of its own in `spec/semantics.ts`.
- No refraction in the airmass, so below 5° the airmasses are a few per cent short. The aerosol aureole that falls
  back into the disc is not added.
- Only the colour of direct light: no earthshine, eclipse, sky foreground or eye.
- One factor at a time in E1. E2 covers the joint distributions of real days.

## Next questions

1. Earthshine: how much does the colour of the dark side change with Earth's clouds and the hemisphere facing the
   Moon? This is where a function of the Moon's geometry could hold (data: DSCOVR EPIC, CERES).
2. Lunar eclipse colour from limb transmission, with stratospheric aerosol and ozone.
3. Night against day aerosol from AERONET's lunar data.
4. The perceived colour: run E2's spectra through the renderer's eye (`eye.colour`). This decides NO₂.
5. A contract of its own for this observable, such as `moon.transmittedColour` ("chromaticity of the direct lunar
   beam at the entrance of the eye"), with its own requirement in `spec/semantics.ts`, to replace the borrowed
   screening threshold.
