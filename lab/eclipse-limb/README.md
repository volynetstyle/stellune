# Eclipse limb

**Question.** How much light does the Earth's clear atmosphere put into the umbra, in what colour, and does it explain
the observed enlargement of the shadow (Danjon 1/85 ≈ 1.18 % of the Earth's radius, Chauvenet 2 %, crater timings
1.6–2.2 %)? This is what `eclipse.limb` will have to add to `moon.eclipseShadow` (solid Earth).

**Method** (`limb.py`):
- A spherical atmosphere: US76 temperatures and the renderer's CLEAR_SKY aerosol layers and ozone, read from `src/`.
- Each grazing ray: its exact bending (Edlén refractivity per band) and its optical depth along the curved path.
- At the Moon: the irradiance across the shadow, conserving radiance and integrating over the limb-darkened solar
  disc, with the Sun at a finite distance.
- The same integral without the air gives the solid Earth's shadow. The difference between the two is the air's.

Run: `lab/.venv/Scripts/python -I lab/eclipse-limb/limb.py` (2.5 min); witnesses: `checks.py` (5 min), `kink.py`.
Scattered light: `diffuse.py` (3.5 min, its witnesses included).

**Results (2026-12-21; converged, not yet compared with measurements):**

| | stratosphere 0.006 (CLEAR_SKY) | 0.03 | 0.1 (volcanic) |
| --- | --- | --- | --- |
| Centre of the umbra, Δm (CIE Y) | 12.1 | 12.8 | 14.8 |
| Half the umbra's radius, Δm | 10.3 | 11.2 | 13.7 |
| Steepest edge in log E, past the geometric umbra (4599.7 km) | 70 km = 1.10 % R | 70 km | 60 km |

- **Convergence** (542.5 nm): the edge stays at 4669 km to within 0.75 km and the centre at 12.60 mag to within 0.01,
  with the x step at 0.25 km, the closest-approach step at 0.025 km, twice the points along each ray, 48 nodes over
  the solar disc and half the step of the direct rays (`out/checks.json`).
- **Energy:** the light the shadow removes over the whole plane at the Moon equals the occulted plus the absorbed
  light, to 0.99992 without air and 0.99991 with it. The air moves light around and creates none.
- **The kink near x ≈ 2000 km is a caustic.** dx/dh changes sign at the US76 tropopause (11 km), where the
  temperature gradient breaks. The fold lands at 3813 km; minus the projected solar radius that is 2026 km, and the
  sharpest kink is at 2065 km. With T smoothed over 3 km the fold and the kink go away (`out/kink.json`). Whether
  a real Moon shows it depends on how sharp the real tropopause is.
- **Enlargement:** brightness falls most steeply 60–70 km past the geometric umbra, 0.9–1.1 % of R, against
  Danjon's 1.18 %. This needs no opaque layer and no larger Earth. A fixed level of light moves out by only
  18–29 km, so the enlargement depends on how the edge is read.
- Bending at the limb: 1.10° at 0 km. Transmission at 550 nm by closest approach: 5e-11 at 0 km, 0.003 at 5 km,
  0.03 at 10 km, 0.09 at 20 km, 0.58 at 30 km.

## Scattered light (`diffuse.py`)

García Muñoz et al. (2011, GRL 38, L14805; arXiv:1106.3050) measured the umbra's spectrum on 2008 Aug 16 at 0.34° from
the shadow's axis: 400:880 nm ≈ 1:20, and flat to within a factor of 2 below 600 nm. Their direct-only models fell 2–3
orders of magnitude from 600 to 400 nm. Sunlight scattered by the limb's air, mostly above 15 km, made up the
difference. `limb.py` carries only the direct light, so `diffuse.py` adds single scattering by molecules and by
aerosol to the same atmosphere:
- the rays that reach each point of the Moon are traced back exactly through the refracting air;
- the scattering angle is about 1°, so the stratospheric aerosol is lognormal sulphate with a Mie phase function
  (n = 1.43, σg = 1.6), not a guessed asymmetry factor;
- sunlight reaches each scattering point along a straight ray, with the solid Earth in the way.

**Witnesses** (`out/diffuse.json`):
- Mie: the Rayleigh limit to 1e-6, Q_ext → 2.02 at x = 2000, and the phase function normalizes to 1 to 1e-6.
- The sunlight's column table against quadrature: to 3e-5.
- The traced rays' bending against `limb.py`'s: to 0.1 %.
- A thin isotropic shell against its closed form: to 3e-4.
- Convergence (`out/diffuse_convergence.json`):
  - 12, 24 and 48 azimuths agree to 5 digits;
  - twice the nodes along each ray: 2e-4;
  - half the closest-approach step: 1.5e-3;
  - rays up to 100 km instead of 80 km: 2e-4.

**Results (2026-12-21; still the three assumed atmospheres, not any eclipse's real state):**

| | stratosphere 0.006, r_eff 0.2 µm | 0.03, 0.3 µm | 0.1 (volcanic), 0.45 µm |
| --- | --- | --- | --- |
| Ångström exponent of the stratospheric aerosol (Mie, 440–675 nm) | 1.48 | 0.79 | 0.12 |
| Centre, Δm (Y): direct / direct + scattered | 12.12 / 12.11 | 12.85 / 12.81 | 15.15 / 14.82 |
| Scattered share of Y: centre / 2280 km / 3600 km | 1.1 / 0.2 / 0.1 % | 4.0 / 0.9 / 0.4 % | 26 / 10 / 8.5 % |
| Scattered share at 417.5 nm: centre / 1200 km / 2280 km | 100 / 92 / 18 % | 100 / 98 / 53 % | 100 / 100 / 95 % |
| 392.5 : 767.5 nm at 2280 km: direct only → with scattering | 2e-4 → 3e-4 | 9e-5 → 7e-4 | 7e-5 → 8e-3 |

- The scattered light is nearly uniform across the umbra, about 1e-7 to 6e-7 of full sunlight, because the
  whole ring of the limb lights every point. Refracted light falls by orders of magnitude toward the centre, so the
  scattered light wins in the blue at the centre, even in a clean stratosphere.
- In Y the scattered light barely matters for clean air. It matters for volcanic air, where it brightens the centre by
  0.3 mag. Volcanic aerosol also flattens the blue spectrum, the effect García Muñoz et al. observed. Their 2008 Moon
  was flatter still: 1:20 at 400:880 nm, against 8e-3 at 392:767 nm in the volcanic case here. The assumed atmosphere
  is not the state of that day: Kasatochi had erupted 9 days earlier, and there were clouds at the terminator.
- With Mie's own spectrum, the volcanic layer dims the direct light more in the red than the renderer's Ångström 1.3
  does: 15.15 mag at the centre instead of 14.82.
- Left out: multiple scattering, refraction of the solar ray on its way to the scattering point, the solar disc's
  size for the scattered light, clouds, and dispersion in the scattered rays' geometry (542.5 nm serves all bands).

## Real air (`realsky.py`)

`PREREGISTRATION.md`'s model. The limb ring is cut into 72 sectors of 5°, one per terminator point of
`inputs/geometry.json`. Each sector has its own locally spherical air, built from:

- MERRA-2's column there (`fetch_merra2.py`): air, ozone, the ground and the WMO tropopause;
- GloSSAC at its latitude (`fetch_glossac.py`): the stratospheric aerosol from that tropopause up, with sizes from the
  525/1020 nm ratio split over 8 Mie bins;
- MERRA-2's column AOD less the stratosphere's, for the troposphere;
- the WGS84 outline's radius at its position angle.

The direct light integrates over each sector's own azimuths, and the scattered light has one azimuth node per sector.

Witnesses (`out/realsky_witness.json`), all before any comparison:

- A uniform clear sky in all 72 sectors gives `limb.py`'s direct light to 5e-9, and `diffuse.py`'s scattered light
  to 2e-7.
- The closest approach that `node()` puts at azimuth f lies there, to 1e-4 rad.
- A sector lights its own side of the Moon. From a sector 180° away, the direct light at 4800 km is zero, and at
  2280 km it is 10⁶ times fainter.
- The per-sector inputs close:
  - ozone, from the ground up, matches MERRA-2's pressure-weighted column to 0.2–0.4 % (geopotential against
    geometric height);
  - the air column closes to 0.1–0.2 %.

The predictions run in CI (`.github/workflows/lab.yml`, one moment per job, 5–20 min each). They are in
`out/realsky/`, from run 50887690218 at 49227a6, and CI's witnesses equal the local ones to 1e-14.

## First comparison, without clouds (`compare.py`, `out/compare.json`)

`compare.py` was committed before any prediction was read, and it ran once. The residual is
r = log10(model) − log10(observed), in dex.

**2011 Jun 15, radial profiles, window's middle:**

| Curve | Mean r | RMS | Points scored | Window's ends (mean) | Where it misses |
| --- | --- | --- | --- | --- | --- |
| 503 nm W | −0.03 | 0.03 | 39 | −0.02 / +0.03 | within 0.05 everywhere |
| 677 nm W | −0.15 | 0.16 | 84 | −0.14 / −0.12 | model too dark, most at 0.2–0.4° (−0.19) |
| 867 nm W | 0.00 | 0.07 | 87 | −0.02 / +0.07 | a tilt: +0.13 inside 0.2°, −0.08 past 0.55° |
| 867 nm E | +0.33 | 0.33 | 87 | +0.35 / +0.26 | model 2.1× too bright at every distance |

The ecliptic reading of the directions changes every mean by 0.01 at most. At the middle moment the disc does not reach
51 of the 138 measured 867 nm W points; they are counted, not scored. The scattered light is under 1 % of these
points' light, so they test the refracted, direct light.

**2008 Aug 16, the umbra/penumbra shape normalised at 742.5 nm:** the mean r ranges from +0.23 to +0.51 over the 14 disc
points, and the RMS from 0.38 to 0.53. By band (median over the points):

| Band (nm) | 417.5 | 442.5 | 467.5 | 492.5 | 517.5 | 542.5 | 592.5 | 617.5 | 667.5 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| r | −0.12 | +0.09 | +0.26 | +0.34 | +0.41 | +0.52 | +0.65 | +0.63 | +0.26 |

Relative to 742.5 nm the model is too bright across the visible, by up to 4.5× at 590–620 nm, at the Chappuis
band's peak. The scattered light is 24 % of the model's umbra at 417.5 nm.

**2019 Jan 21, Tycho:** the model gives 12.56 mag in Y (direct alone 12.58) against the reported 10.75 mag, 5× darker.
It is not scored, because that measurement's error is not known.

**What this says, before any change:**

- The W direction (the limb over the Atlantic) lands within 0.15 dex in all three colours.
- The E direction (the western Pacific) is 0.33 too bright at 867 nm.
- The 2008 shape misses by the most where ozone absorbs.
- The written cloud prediction:
  - fits the 2011 E sign: clouds can only darken the refracted red light;
  - fits the 867 W tilt: it is too bright at the centre;
  - runs against the 2008 sign: it says the blue-to-742.5 ratio rises, and the model's is already too high.

The second step tests this. No parameter has been changed for any of these numbers.


## 2008 after the first comparison (post hoc: `diagnose_2008.py`, `out/diagnose_2008.json`)

The first comparison's 2008 reference was wrong (PREREGISTRATION.md, amendments after the first comparison). It took
the umbra's southern spot at 22:11, when that spot was still in the umbra, so the model divided umbral light by umbral
light. The papers' penumbra region lay near the North pole. With that reference (CI run 50893812819), and the ozone
ablation on it, the medians over the 14 spots are:

| Band (nm) | 417.5 | 442.5 | 467.5 | 492.5 | 517.5 | 542.5 | 592.5 | 617.5 | 667.5 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| r, first comparison | −0.12 | +0.09 | +0.26 | +0.34 | +0.41 | +0.52 | +0.65 | +0.63 | +0.26 |
| r, corrected reference | −1.84 | −1.31 | −0.91 | −0.69 | −0.56 | −0.45 | −0.28 | −0.14 | −0.06 |
| ozone's imprint (k = 1 against 0) | +0.04 | +0.03 | 0.00 | −0.07 | −0.18 | −0.33 | −0.52 | −0.46 | −0.16 |

- **What the wrong reference did.** It produced the Chappuis-shaped residual: with the correct reference, ozone's
  imprint returns to the ratio, −0.52 dex at 592.5 nm. It also hid a large blue deficit, because the umbral
  denominator lacked the blue as well.
- **Ozone does not explain what remains.** One ozone scale explains 3 % of each spot's residual. It would be 1.56–1.61
  at every spot: consistent between spots, and explaining nothing. With a free constant it explains 84 %, but only
  with a negative scale (−1.15), which is not physical. The residual is not ozone-shaped.
- **What remains.** The residual is smooth. The model's umbra lacks blue light roughly as λ⁻⁸, a factor of 70 at
  417.5 nm, falling to 15 % at 667.5 nm. In the model, scattered light is 24 % of the umbra's light at 417.5 nm and
  under 1 % past 500 nm.
- **What this test is.** A spectral-shape diagnostic, made post hoc, under a reduction that is not fully known. The
  papers do not say whether the published curve includes Pallé et al.'s penumbra/full-Moon polynomial. García Muñoz
  et al.'s own fit needed a free fourth-order continuum and a free ozone factor. The two regions' reflectances
  differ. So no absolute "X dex" claim is made.
- **Next suspects, in order.**
  1. Whether the published curve and the model's ratio are the same observable.
  2. Then the scattered light's size: the 9-day-old Kasatochi plume, which GloSSAC's monthly zonal mean may not
     hold in these sectors, and multiple scattering.

### The observable, bounded (`diagnose_2008_reduction.py`, `out/diagnose_2008_reduction.json`)

What could make the published curve and the model's ratio differ before any air enters, at most, in dex of the shape
normalised at 742.5 nm (no new 72-sector run):

| Band (nm) | 417.5 | 442.5 | 467.5 | 492.5 | 517.5 | 542.5 | 592.5 | 617.5 | 667.5 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| residual, corrected reference | −1.84 | −1.31 | −0.91 | −0.69 | −0.56 | −0.45 | −0.28 | −0.14 | −0.06 |
| chromatic solar limb darkening, net | −0.03 | −0.02 | −0.01 | −0.01 | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 |
| largest colour of the penumbra/full-Moon polynomial | −0.11 | −0.10 | −0.09 | −0.07 | −0.06 | −0.05 | −0.04 | −0.03 | −0.02 |
| reading the curve | ±0.02 | ±0.02 | ±0.02 | ±0.02 | ±0.02 | ±0.02 | ±0.01 | ±0.01 | ±0.01 |
| sum of these bounds | 0.17 | 0.14 | 0.12 | 0.10 | 0.08 | 0.07 | 0.05 | 0.04 | 0.02 |

- *Limb darkening.* The renderer's chromatic law, in place of the lab's grey u = 0.6, changes the reference by
  under 0.01 dex. The reference points see 44–51 % of the Sun. It changes the umbra's refracted light by −0.04 dex
  at 417.5 nm, and it widens the deficit; it does not close it.
- *An independent check of `realsky.py`.* The geometry of the reference alone (the solar disc outside the Earth's)
  gives a visible share of 0.444. The 72-sector model's reference light at 742.5 nm is 0.442. Refracted light
  there is negligible.
- *The polynomial.* The bound is the bluest penumbra/full-Moon colour anywhere in the penumbra: 0.11 dex at 417.5 nm.
- *The two regions' reflectance.* This is not computed. To make −1.84 dex it would have to differ by a factor of
  70 in colour between two polar highland regions. Across the whole Moon, mare to highland, the 415/750 nm ratio
  varies by well under a factor of 2.

So the reduction can account for at most about 0.2 dex at 417.5 nm. **The blue deficit of about 1.8 dex is missing
light**, unless the published curve is a different quantity altogether. Step 2 is the next: which mechanism, and
which part of the limb, should have given it.

### Who lights the umbra, and the missing light's form (`diagnose_2008_scatter.py`, `out/diagnose_2008_scatter.json`)

CI run 50897763355 split the 2008 umbra's light by mechanism and limb sector (`realsky.py --parts`). The parts
reproduce the earlier totals to 2e-14. Medians over the 14 spots, in E/E_sun:

| Mechanism | 417.5 nm | 442.5 nm | 542.5 nm | 742.5 nm |
| --- | --- | --- | --- | --- |
| direct (refracted) | 8.0e-7 (76 %) | 3.2e-6 (92 %) | 3.8e-5 (99.6 %) | 8.9e-4 (100 %) |
| Rayleigh scattering | 1.3e-7 (12 %) | 1.2e-7 (3.5 %) | 5.4e-8 | 7.9e-8 |
| stratospheric aerosol | 1.2e-7 (12 %) | 1.4e-7 (4.2 %) | 8.7e-8 | 1.9e-7 |
| tropospheric aerosol | 1.3e-10 | 5.5e-10 | 8.0e-9 | 1.6e-7 |

- *Where the light comes from.* Half of the direct light at 742.5 nm comes through six sectors near the North pole
  (66°–77° N). The scattered light is spread over 25–33 sectors.
- *The missing light is flat.* Anchored at the model's 742.5 nm, it is 7.2e-5, 6.7e-5 and 6.8e-5 of E_sun at 417.5,
  442.5 and 542.5 nm. For the stratospheric scattering alone to supply it, that scattering would have to grow
  590–780 times, and grow most where small sulphate scatters least.
- *Its form: additive grey light.* Add to the model's umbra/penumbra ratio a constant c, i.e. light with the
  reference region's spectrum, normalise at 742.5 nm, and find c per spot. This tests the form, like the ozone
  projection; c is not adopted. With c = 1.4–2.4e-4 of the reference light, it explains 99.8–99.9 % of the
  residual's sum of squares at every spot. What is left is within ±0.07 dex in every band, inside the observable's
  bound. Ozone explained 3 %.
- *What could be grey and that faint.* The spectrum cannot tell:
  - moonlight from the bright, penumbral part of the disc a few arcminutes away, scattered in the telescope or the
    sky. This was a partial eclipse. García Muñoz et al. (p. 10) found the solar lines of the undivided umbra
    spectrum "unexpectedly deep" and suspected the sky subtraction. Unscattered moonlight carries full-depth solar
    lines, so this fits, but it is not a proof;
  - large, grey scatterers at the limb: cloud tops, or ash from Kasatochi.

  The first lies in the observation. The second lies outside Stellune's clear-sky scope, or in ash that GloSSAC's
  sulphate inversion does not represent. Neither calls for scaling up the clear-sky transport's sulphate
  scattering.
- *What 2008 is now.* It is consistent with the model to ±0.07 dex in shape, once an unknown additive grey light is
  allowed. So it is a weak quantitative witness of the limb transport: it says little until that light's origin is
  known. A spatial Kasatochi state (step 3) only matters if the plume's particles scatter grey: ash, not sulphate.

### 2008 closed

Status: **a weak witness, compatible in shape, with an additive light it does not explain.** Once that light is
allowed, the shape agrees with the model to ±0.07 dex. 2008 validates neither the absolute brightness nor any new
physics. The contaminant may be stray moonlight, clouds or ash; finding out which is not Stellune's job. No
transport work follows from 2008:

- no spatial Kasatochi state: the decomposition rules out sulphate, and ash would mean modelling one volcano's day;
- no multiple scattering: it would add bluish light, and the observation does not ask for that shape.

The lab moves back up a level, to the Moon's own colour: the spatial-colour oracle, then the opposition surge.

## Next: real eclipses, no fitting

Several eclipses with different atmospheres. For each, the model gets that night's geometry and an aerosol state from an
independent source. It must then predict, without fitting, the brightness, the spectral shape, the radial profile and
how they depend on the aerosol. The Danjon scale is not a primary measure: it mixes transparency, colour and the eye.

| Eclipse | Atmosphere | Measurement to predict |
| --- | --- | --- |
| 2008 Aug 16 | Kasatochi, 9 days old, plus clouds | spectrum at 0.34°, 400–880 nm (García Muñoz et al. 2011, arXiv:1106.3050) |
| 2011 Jun 15 | Grímsvötn (3 weeks old) and Nabro (3 days) | 503/677/867 nm surface photometry across the umbra (Ugolnikov et al., arXiv:1106.6178) |
| 2004 May 4, 2004 Oct 28 | background | U(d) in colours, used for limb aerosol (Ugolnikov & Maslov 2006, JQSRT 102, 499) |
| 2019 Jan 21 | clean | about 10.75 mag at mid-totality, white light (Strassmeier et al., arXiv:2002.08690) |
| 1992 Dec 9 | Pinatubo | (not yet found: calibrated photometry) |

- Aerosol from GloSSAC (SAGE, OSIRIS, CALIPSO), not from Keen's eclipse-derived AOD, which would be circular. Ozone
  from the same date's satellite record.
- Clouds are outside the model: Stellune models a stated clear atmosphere, not a historical day's weather
  (PREREGISTRATION.md). A measurement whose light crossed clouds is a confounder of the validation. The O₂ and H₂O
  bands are left out of the comparisons where a measurement's band covers them.
- Also open: whether the caustic at the tropopause survives a real temperature profile.
