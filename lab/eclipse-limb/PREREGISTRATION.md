# Pre-registration: `eclipse.limb` against real eclipses

Fixed on 2026-12-21, before the model has seen any real eclipse's inputs. Any change to this file after the first
comparison is a commit of its own, saying why. Every result names the version of this file it was made under.

## The question

The question is not what atmosphere matches the Moon at time t. It is this:

    (time, geometry, the Earth-limb atmosphere along the photon paths)  →  E_λ(x, t) / E_sun,λ

for points x of the lunar disc. The atmosphere is 𝒜(t, θ, h): its state at the limb location θ (a position angle
around the shadow's axis, which is a point of the terminator, a latitude and a longitude) and height h. This replaces
the old A(t) along the Moon's worldline, which was the wrong domain: the air under the Moon does not set the eclipsed
Moon's light.

## The rule

- No parameter of the model or of its inputs is chosen from these eclipses' lunar observations.
- The inputs come from outside: the ephemeris, and satellite and reanalysis records of the atmosphere.
- One model and one configuration serve every case.
- A miss is a measurement. It gets reported, and then the physics is examined. No knob is turned for one eclipse.

**Already known when this was written.** The 2008 spectrum's shape (420:875 nm ≈ 1:19) was known when `diffuse.py`
was written. Its three atmospheres are assumed, not that day's state, and none was chosen to match it. The 2011
curves have been read from their figure and plotted, but not compared with the model.

## The model

`limb.py` and `diffuse.py` as of 5579521, with these changes. All of them are made, and witnessed, before the first
comparison:

1. **Real geometry.** For each case's time, the Sun and the Moon come from Stellune's own ephemeris (`src/astro`, the
   same as `moon.eclipseShadow`). That gives the distance from the shadow's axis and the position angle of each lunar
   point, and the Moon's distance.
2. **A local atmosphere per limb azimuth.** Each azimuth of the limb ring maps to a terminator point, a latitude and a
   longitude at that time. Each point is treated as locally spherically symmetric, with its own profiles. The direct
   light integrates over the solar disc per azimuth, and the scattered light uses its own azimuth nodes. Left out:
   the rays' horizontal travel through the air (about ±1000 km along the path).
3. **Profiles at each terminator point:**
   - temperature and pressure, giving refractivity and Rayleigh scattering;
   - ozone;
   - stratospheric aerosol;
   - tropospheric aerosol.

   Water vapour, O₂ and O₂–O₂ are not modelled, so the wavelengths they absorb are left out of the comparison (below).
4. **The Sun and the scattering optics.** As in the lab now:
   - grey limb darkening, u = 0.6;
   - sulphate Mie with σg = 1.6 and n = 1.43;
   - tropospheric aerosol with Henyey–Greenstein g = 0.7 and albedo 0.95.

## The inputs, and how each is reduced (fixed now)

| Quantity | Source | Reduction |
| --- | --- | --- |
| Sun, Moon, Earth | Stellune `src/astro` | none |
| Stratospheric aerosol extinction | GloSSAC v2.24 (monthly zonal means, 525 and 1020 nm, 0.5 km, 5° in latitude) | the eclipse's month, interpolated to each terminator point's latitude, from that point's tropopause upward |
| Its particle size | the same, the 525/1020 nm extinction ratio | r_eff of lognormal sulphate with σg = 1.6, from `diffuse.sulphate()`, per point and height, held within 0.05–1.0 µm |
| Temperature, pressure, ozone; tropopause | MERRA-2 `M2I3NVASM` (3-hourly, 72 levels) | the nearest time, at each terminator point; the tropopause from its temperature profile (WMO lapse-rate rule) |
| Tropospheric aerosol | MERRA-2 `M2T1NXAER` (`TOTEXTTAU`, `TOTANGSTR`) | the column at each point, spread over the renderer's boundary-layer and free-troposphere shapes in CLEAR_SKY's split (0.08 : 0.013) |
| Ozone cross-section at 867 nm (outside the renderer's bands) | Serdyuchenko et al. 2014 (Bremen, 233 K), the renderer's source | the band mean over the measurement's band; the file's hash recorded |
| Clouds (the second step only) | MERRA-2 `M2T1NXRAD` (`CLDTOT`) and `M2T1NXSLV` (`CLDPRS`) | see the second step, below |

These are global records built from satellites and assimilation, independent of lunar eclipses. Keen's AOD, derived
from eclipses, is not an input.

## The cases and what each must predict

### 2011 Jun 15: radial profiles in three colours (Ugolnikov, Maslov & Korotkiy, arXiv:1106.6178)

- **Quantity:** "surface relative brightness", the brightness of a lunar surface element in the umbra over the same
  element outside the shadow, which is E/E_sun with the reflectance cancelled. It is measured in narrow bands at
  503, 677 and 867 nm, against the distance from the umbra's centre in degrees.
- **Directions:** 30° north of the equator in their Fig. 1. W for all three bands, E for 867 nm only. Taken as
  position angles 300° (W) and 60° (E) from the shadow's centre, measured from celestial north through east. This
  reading of "the equator" is not certain, so the result is also computed for the ecliptic's frame, and both are
  reported.
- **Times:** each profile is put together over its observing window. W (all bands) covers the first 15 min of
  totality and E (867 nm) its last 35 min. Totality, from our ephemeris with Danjon's 1/85 enlargement, runs
  19:22:25 to 21:02:49 UT; NASA publishes 19:22:30 and 21:02:42. That puts W at 19:22:25–19:37:25 and E at
  20:27:49–21:02:49. The model is evaluated at each window's middle, and its ends are reported as a sensitivity.
  *Amended before any comparison* (see the note at the end).
- **Data:** `observed/2011-06-15_fig2.csv`, read from the PDF's vector paths by `observed/extract_2011.py` (the PDF's
  SHA-256 is in the script). The reading is good to ±0.009 dex (half the line width). The paper gives no measurement
  errors.
- Their own gaseous-atmosphere curves (dashed, also extracted) are a peer, not a target.

### 2008 Aug 16: the spectrum's shape (García Muñoz et al., arXiv:1106.3050; Pallé et al. 2009)

- **Quantity:** the ratio of the umbra spectrum (21:36 UT, e ≈ 0.34° from the shadow's axis) to the penumbra spectrum
  (22:11 UT), as Pallé et al. derived it. It is flux-uncalibrated, so only its shape counts. The model predicts
  E(λ; umbra point, 21:36) / E(λ; penumbra point, 22:11).
- **The lunar point:** neither paper gives it beyond e. The model takes every point of the disc with e = 0.34° at
  21:36, follows the same selenographic point to 22:11, and reports the range. No point is chosen.
- **Normalisation and bands:** the shape is normalised at the 742.5 nm band. It is compared at the renderer's band
  centres outside absorption bands:
  - compared: 417.5, 442.5, 467.5, 492.5, 517.5, 542.5, 592.5, 617.5, 667.5 nm;
  - left out: 567.5 and 642.5 (O₂–O₂ at 577 and 630), 692.5 (O₂ B), 717.5 (H₂O) and 767.5 (O₂ A).
- **Data:** `observed/2008-08-16_spectrum.csv`, read by `observed/extract_2008.py` from the five identical copies on
  page 20. They agree to 1e-4. The reading is good to ±0.0024 in value (half the line width), about ±5 % at the blue
  end.

### 2019 Jan 21: one white-light point (Strassmeier et al., arXiv:2002.08690)

- **Quantity:** Tycho at mid-totality (5:12 UT) dimmed by 10.75 mag "in approximately white light". The counts are
  uncalibrated, and cirrus grew to about 2 mag of extinction by the end of the night.
- The model gives Y at Tycho's position. It is reported, not scored: the measurement's uncertainty is not known.
- **Qualitative:** S/N 85 at 742–907 nm against 3 at 480–544 nm during the umbra.

### Not yet obtained

- 2004 May 4 and Oct 28 (Ugolnikov & Maslov 2006, JQSRT 102, 499): the background stratosphere.
- 1992 Dec 9 (Pinatubo): no calibrated photometry found yet.

## The comparison (fixed now)

- **Residual:** for every measured point, r = log10(model) − log10(observed).
- **Summary:** per case and band, the mean and RMS of r over the measured range. For 2008, the same over the
  normalised shape.
- **Diagnostic:** the direct and scattered parts of every predicted point are reported with it.
- **No pass/fail threshold now.** The first comparison measures the model's error. `eclipse.limb`'s tolerance is
  set later, from the error that turns out attainable.

## The second step: clouds (after the first comparison is committed)

- **Source:** MERRA-2 cloud fraction and cloud-top pressure at each terminator point. A ray whose closest approach is
  below the cloud top is cut, weighted by the cloud fraction.
- **Prediction, written now (direction only):**
  - Clouds cut the low refracted rays. Those rays reach the umbra's centre, mostly in the red and near infrared, so
    the inner umbra darkens there.
  - The scattered light comes mostly from above 15 km and barely changes, so its share rises.
  - The 2008 shape's blue-to-742.5 nm ratio rises.
  - The 2011 867 and 677 nm curves fall at small distances, more than at the umbra's edge.

## Blocked

GloSSAC and MERRA-2 need an Earthdata login (NASA), and both requests redirect to it. Nothing above depends on
anything else that is not yet in hand.

## Amendments

- **2026-12-21, before any comparison: the 2011 times.** The first version took the times of the paper's Fig. 3
  caption (19.25 and 20.46 UT) as observing moments. `geometry.mts` showed that 19.25 UT is before totality began.
  20.46 UT is the start of the last 35 minutes (20:27:49 here), so the caption gives window boundaries for the
  limb's longitudes, not moments. The windows replace them. No model output existed for any case when this was
  changed.

- **2026-12-21, before any comparison: the reductions the first version left open.** Written once `realsky.py`'s
  witnesses passed and before any of its predictions existed. Each is fixed by a data product's definition or by the
  geometry, not by an eclipse.
  - *Tropospheric aerosol.* `TOTEXTTAU` is the whole column's AOD at 550 nm, stratosphere included, and GloSSAC
    already supplies that part. The troposphere gets `TOTEXTTAU` less GloSSAC's AOD at 550 nm above the point's
    tropopause (from the Mie spectra of its sizes), never below zero. Its spectrum follows `TOTANGSTR` as an Ångström
    exponent. Its two shapes start at the ground, not at sea level.
  - *GloSSAC's gaps.* Between the 5° bands' centres the values are interpolated linearly; where one band has no value,
    the other's is used; beyond ±77.5° the end band is used. Between the tropopause and GloSSAC's lowest height with a
    value, often above it, that lowest value is used. Above its highest height, none. 386 and 452 nm are not used.
  - *Particle size.* Within 0.05–1.0 µm the 525/1020 nm ratio falls monotonically, from 11.04 to 0.823, so each ratio
    has one size; ratios beyond these take the range's ends. At each height the size is split over 8 bins spaced
    evenly in log r over that range, linear in log r between the bins' middles. Each bin has its own Mie spectrum and
    phase function.
  - *MERRA-2 to heights.*
    - Air: number density PL/(kT), log-linear between levels. Above the model's top (about 73 km) the top layer's
      slope continues to 120 km.
    - Ozone: the mass mixing ratio times the air's density over the molar mass, zero above the top.
    - The ground: the lowest level's height less half its layer's hydrostatic thickness.
    - The tropopause: the WMO rule on the levels, linear between them, with GloSSAC's zonal tropopause only if the
      rule finds none.
  - *Geometry.*
    - The limb's radius per sector: the WGS84 outline seen along the shadow's axis, to first order in ΔR/R. The rays
      move out by ΔR and keep the mean sphere's bending and depth.
    - The Sun's distance per moment, for the solar disc's size.
    - Each lunar point's own distance along the axis, not the Moon's centre's (the near side is about 1700 km
      nearer).
    - `inputs/geometry.json` now carries `sun_km` and `axis_dec_deg`.
  - *2011 bands.* The paper gives no width. Rayleigh scattering, refraction and aerosol are taken at the band's
    centre, and ozone is averaged over ±5 nm. The scattered light uses `diffuse.py`'s 542.5 nm ray geometry at every
    wavelength, as `diffuse.py` does.
  - *2011 profiles.* Points every 0.01° from 0 to 0.80° along each direction, on the disc. The residual interpolates
    log10 E linearly in e to each measured point.
  - *Inputs kept.* The reduced columns (`inputs/merra2/`) and GloSSAC's months (`inputs/glossac/`) are tracked, so the
    model runs in CI without a login. Their requests and SHA-256s are in `inputs/merra2.json` and
    `inputs/glossac.json`.

### After the first comparison (0896216)

The first comparison stands as recorded. What follows was written after it, says so, and changes no model parameter.

- **2026-12-21: what Stellune models, and so what clouds are for.** Stellune models the sky of a given astronomical
  geometry through a stated, clear atmosphere: global aerosol, ozone and the like. The weather and cloud fields of a
  particular historical day are not part of the scene. Clouds therefore leave the model's path: no cloud step, and no
  cloud term in `eclipse.limb`.
  - They remain a confounder of the validation. A measurement whose light crossed clouds at the limb is outside the
    strict score, or serves as a qualitative stress case.
  - MERRA-2's clouds may be used once, as an outside witness, to ask whether the weather on the limb explains the
    2011 E outlier (+0.33 dex at 867 nm). They do not enter the model.
  - The cloud prediction written above stays written. It is checked, if at all, only in that diagnostic.
- **2026-12-21: the 2008 reference region, corrected after the comparison.**
  - *What was wrong.* The case took the penumbra spectrum (22:11 UT) at the same selenographic point as the umbra's
    (21:36). Our ephemeris puts that point at e = 0.48–0.56° at 22:11, still inside the umbra (0.678°). It is lit at
    1.6e-3 of the Sun, so the model divided umbral light by umbral light, and the Chappuis band largely cancelled.
  - *What the paper says.* García Muñoz et al. (arXiv:1106.3050, p. 4) call the 22:11 spectrum "penumbra". Pallé et
    al. (2009, arXiv:0906.2958, supplement p. 16) "alternatively observe[d] two (umbra and penumbra) regions located
    near the North and South lunar poles".
  - *The correction.* The umbra points lie near the South pole, at selenographic latitudes −56° to −81°. So the
    reference is now each umbra point's mirror in the lunar equator at 22:11. Those points lie at e = 0.86–0.95°,
    inside the penumbra (`north_mirror_at_2211` in `inputs/geometry.json`); none is chosen.
  - *What is not modelled.* Pallé et al. also multiplied their ratio by a fourth-order polynomial: the continuum of
    a penumbra/full-Moon ratio. Whether the published curve includes it is not stated, so it is not modelled. Two
    regions' different reflectances are not modelled either.
  - *How it is labelled.* This was found while diagnosing the residual, so the corrected comparison is reported as
    post hoc, next to the first.
- **2026-12-21: the ozone ablation (diagnostic).** On the corrected 2008 case, the model runs again with every
  sector's ozone times 0, 0.9 and 1.1. `diagnose_2008.py`, committed before those runs, reports:
  - the ozone imprint on the shape;
  - the derivative ∂ log10 shape/∂k at k = 1;
  - per disc point, the share of the residual it explains, and the scale it implies.

  The question is whether the residual has ozone's form. The implied scale is not adopted. If the form does not
  match, the next suspects are multiple scattering, the aerosol's spectral inversion, the coupling of refraction and
  extinction, the solar spectrum and bandpass, and the averaging over the geometry.
