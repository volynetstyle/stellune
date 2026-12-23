# Which map and which law replace `moon.jpg` (rules fixed 2026-12-23, before any EPIC pixel was read)

Read so far: the structure and labels of one EPIC file, and the dates of all 462 (geometry of the Moon only). The gate is the
[contract](CONTRACT.md)'s: RMS ≤ 0.05 mag and p95 ≤ 0.10 mag per 1′ patch.

## The candidates

On WAC's 0.5° near-side grids (`moon-spatial-colour/inputs/wac`); a 1′ patch is 3.7° at the centre of the disc.

**Y(x)** is WAC_EMP, which is already at i = 30°, e = 0°, g = 30°, over its bands from 360 nm weighted by ȳ × the solar
spectrum. EMP ends at 60° of latitude. From there to 70°, MDRHAP takes over, scaled per band and hemisphere by the
median EMP/MDRHAP at 50–60°.

- **M0** the luminance of `moon.jpg` × Lommel–Seeliger, μ0/(μ0 + μ).
- **M1** Y × Lommel–Seeliger.
- **M2** Y × P(i, e, g)/P(30°, 0°, 30°), P being Hapke's reflectance with the near side's median parameters.
- **M3** the same with two sets of medians, maria and highlands, parted by Otsu's threshold on ln Y.
- **M4** the same with the parameters of each place.

Hapke's form as in `moon-spatial-colour`: lobe "back", isotropic 2002, half-integer registration. **Nothing in any candidate
is fitted to EPIC.**

## The witness

DSCOVR EPIC L1A Lunar V1, bands 443, 551 and 680 nm.

- **Dates.** The near side (Moon's phase from the Earth under 40°), a complete set of four files, the Moon out of reach of the
  Earth's shadow: the first such date of every year, and its first file. 2015-07-01, 2016-04-21, 2017-01-13, 2020-03-09,
  2021-01-27, 2022-01-16, 2023-01-06, 2024-01-26, 2025-01-14, 2026-01-05.
- **Geometry.** Latitude and longitude from the file. Directions to the Sun and to the camera by least squares on the file's
  zenith angles; from them i, e and g, and the place on the disc.
- **Background.** The median of the pixels between 1.3 and 2 radii from the disc's centre is taken away.
- **Registration.** One shift per image and band, within ±4 pixels in steps of 0.5, that gives the best correlation
  with M1 within 70° of the disc's centre. The same shift serves every candidate, M0 too. A date with a correlation
  under 0.9 is rejected and named; if more than three are, the experiment stops. The verdict without the shift is reported.
- **Patches.** 1′ squares as in `moon-spatial-colour`: at least 90 % of the pixels that a full square holds, lit
  and with data for every candidate. Each candidate is computed at EPIC's own pixels and summed over the same ones.
- **Scale.** Each band is normalised to its sum over the patches, then the three are added with weights ȳ × the solar
  spectrum. No calibration factor of EPIC enters.

Δm per patch, RMS and p95 of |Δm| per date.

## Judgement

- **The floor first.** Residuals on cells of 4° in latitude and longitude; over all pairs of dates, the RMS of the
  difference divided by √2; the median of the pairs. A wrong law makes dates differ too (the synthetic images showed
  0.04 mag for M1 with a perfect witness), so the floor is the least over the candidates. If it is over 0.025 mag,
  EPIC cannot judge the gate. It does not see an error common to all dates, such as EPIC's own blur.
- **A candidate passes** when the medians over the dates of RMS and of p95 are both within the gate. The worst date is
  named beside them.
- **The simplest that passes is taken,** in the order M1, M2, M3, M4. M0 is computed to see what is gained; it is not
  a candidate for v1.
- If none passes, the residual is shown and nothing is chosen. The gate does not move.
- **At 30°, 60° and 90°** the chosen one is compared with M4 in the geometry of `moon-spatial-colour` (waxing). This is agreement
  with WAC, not validation, and decides nothing.

One run. Before it, the script must recover a known surface from synthetic images with noise and a known shift.

## Amendment 1 (2026-12-23, after the files were fetched, before any image was looked at)

The files carry the fields for latitude, longitude and zenith angles, but they are empty in all ten, and so is the mask. Read
besides them: the attributes, among them whole-frame statistics. Only the geometry and the registration change:

- **Directions** to the camera and to the Sun from the attributes: geocentric positions of DSCOVR, the Moon and the Sun, per
  band. They are turned to the Moon's axes by the IAU (WGCCRE 2009) rotation. The Moon's radius in the image follows from the distance and
  the camera (15 µm pixels, focal length 2829.4 mm); it is not fitted.
- **Registration.** Centre and roll are fitted per image and band for the best correlation with M1 within 70° of the
  disc's centre: first the centroid of the bright pixels and the roll in steps of 3°, both hands, then a
  continuous search. The hand must come out the same in all dates. One registration serves every candidate.
- **The verdict "without the shift"** has no meaning now. In its place the whole verdict is repeated with the
  registration fitted to M4, and reported: a choice that depends on that is not a choice.
- The correlation that rejects a date, the patches, the scale, the floor, the gate and the order stay.
