# Pre-registration: the least description of the aerosol

**In force since 2026-12-23**, approved by the user with corrections, all of them made here before anything was computed: the rule of stopping, the meaning of a tie, heights, clean air, the reserve.

The question is in [QUESTION.md](QUESTION.md), the evidence in [EVIDENCE.md](EVIDENCE.md). It is changed only by dated amendments at its end, each saying what was already known when it was made. A gate is never moved after its result.

## 1. What is asked

How far can the angular distribution of scattered light be recovered from the spectral extinction of the direct Sun alone?

Two limits, never to be confused. With R the computed field of light, θ the numbers of a compact form, d the distance of 7.2:

- **Limit of representation:** θ\* = arg min d(R(θ), R_ref). The best the form can do.
- **Limit of recovery:** θ̂ = f(τ440, τ675, τ870). What the form does when only the direct Sun is known.

| with θ\* | with θ̂ | conclusion |
|---|---|---|
| passes | passes | representation and information are sufficient |
| passes | fails | **the numbers cannot be recovered**: a problem of identification |
| fails | fails | the representation itself is not sufficient |
| fails | passes | a fault of ours: the optimiser or the criteria disagree. Found and mended before anything else |

And then: does the sky so predicted agree with the measured one, at sites the constants have never seen?

A "no" to any of them is a result.

## 2. What is known already

Said here so that it is not later taken for a discovery.

- Stellune's present sky is 31 to 46 % too bright at 10 to 30° from the Sun against Kider, one day of unknown aerosol.
- Lee and Hernández-Andrés 2003 has been read, numbers included. The twilight is not unseen; it is **unused**.
- Of the test sites below only the number of days and scans is known. No radiance of theirs was looked at. Of the training sites, a day and a week of GSFC were looked at for evenness.

## 3. The forms

| | numbers of a day | particles | constants |
|---|---|---|---|
| **A0** | depth | Stellune's of today | none |
| **A1** | depth, Ångström exponent | one mixture, always the same | 12 |
| **A2** | depth of the fine kind, depth of the coarse kind | two kinds | 11 |
| **A3** | A2 + absorption of the fine kind | as A2 | those of A2 |
| **A4** | A3 + depth of the stratosphere | + droplets of sulphuric acid, from the literature | those of A2 |
| **A5** | A4 + scale height of the lower layer | as A4 | those of A2 |
| *A1α* | *as A1* | *the mixture follows the exponent* | *13* |

- The two kinds: lognormal. Fine: radius, width, real and imaginary index; spheres (4). Coarse: radius, width, real index, imaginary index at 440 and from 675 nm on, share of spheroids (6). With the scale height of the layer, 11.
- **A1 is made of the same two kinds**, mixed in one trained ratio (12). Its extinction follows the day's exponent; its phase function and albedo do not.
- Air, ozone and ground are the same for all forms and given from outside.

**A richer form does not have to ask for more information.** Its further numbers may be tied to the depths by a law of the world. So each of A3 to A5 is tried in two ways:

- **free**, with θ\*: only for the limit of representation;
- **tied**, with θ̂ from the same three depths as A1 and A2, by laws fixed here and trained on the training sites:

| | law | constants added |
|---|---|---|
| **A3t** | ln(imaginary index of the fine kind) = a₀ + a₁ ln τ440 + a₂ ln τ675 + a₃ ln τ870 | 4 |
| **A4t** | A3t, and the depth of the stratosphere is one constant, taken from both of the other depths | 1 |
| **A5t** | A4t, and ln(scale height) = b₀ + b₁ ln τ440 + b₂ ln τ675 + b₃ ln τ870 | 4 |

A value outside its physical limits (section 8) is set to the limit. No other laws are tried.

***A1α*, the control without physics.** It lets the mixture depend on the exponent by a trained curve. It cannot be chosen, but **if in no cell it is worse than A2 by more than the margin of section 9, the result says in so many words: the physics of two kinds was not shown to be needed.** Physics gets no points for its equations.

## 4. The same information for every form

**Tier 1, the direct Sun.** Depths at 440, 675 and 870 nm, version 3, level 2, and nothing else. All sites have them.

- A0: the depth at 550 nm, from the straight line below.
- A1, A1α: least squares of ln(depth) on ln(wavelength).
- A2: least squares of the same three depths by the two extinction curves, neither below zero.
- A3t to A5t: the same, after the laws of section 3 have set the rest.
- Weights in all: 0.01 / air mass, the error of the depth.

**Tier 2, the direct Sun and the almucantar.** The day numbers of A1, A2 and the free A3 are fitted to both, by one rule and with one weighting. This is a separate branch: it neither accepts nor rejects a form, and tells where a failure of tier 1 comes from.

Forms are compared **only within a tier**. No form is given the inversion's sizes, index or fine and coarse depths of a test day.

Allowed to all alike, because it is not from the sky's radiance: ground albedo from the inversion's file (MODIS), ozone, nitrogen dioxide and pressure from the file of depths.

## 5. Sites

Split **by station**. A station's days are never divided. No training site is nearer than 467 km to a test site.

| air | training | test | class according to |
|---|---|---|---|
| dust | Banizoumbou, Dakar, Solar_Village | Capo_Verde, Ouagadougou | [Giles 2012](https://ntrs.nasa.gov/citations/20120010646), Table 2 |
| smoke | Abracos_Hill, Bonanza_Creek, Mongu | Alta_Floresta, Lake_Argyle | the same |
| town | GSFC, Mexico_City, Shirahama | Ispra, Moldova | the same |
| country | BONDVILLE, Cart_Site, Toravere | Cabauw, Sioux_Falls | "rural" in the [BSRN list](https://wiki.pangaea.de/wiki/BSRN), temperate or cold climate, below 1000 m |
| sea | Ascension_Island, Midway_Island, Tahiti | Lanai, Nauru | [Sayer 2012](https://ntrs.nasa.gov/citations/20120002595), Table 1 |

The rule, applied without a look at any radiance: the published list; at least 200 days with a level 2 retrieval in 1999 to 2019; alphabetical order; the odd ones train, the even ones test. For the country the list was cut to five known AERONET sites beforehand. All ten test sites have both almucantars and principal planes (one month of each was counted).

**Mixed air, never trained on:** Ilorin, Kanpur, SEDE_BOKER, XiangHe. With them, and by leaving out one air at a time, the transfer to an unknown air is tried. Reported; it accepts and rejects nothing.

**Days.** 40 a site. The days are put in the order of SHA-256 of `site|yyyy-mm-dd`; the first 40 that meet the conditions are taken, one almucantar a day (the first of level 2) and the principal plane nearest to it within 60 minutes.

**The one extension**, fixed now so that nobody can look for convenient days later. If any cell of 7.3 is undecided, once and for **all** forms and **all** airs alike: the next 40 days in the same order at each test site, and 40 days of one reserve site for each air.

| dust | smoke | town | country | sea |
|---|---|---|---|---|
| Bahrain | CUIABA-MIRANDA | Paris | MetObs_Lindenberg | Amsterdam_Island |

The first three from Dubovik 2002, the others from the lists above. Amsterdam_Island has only 141 days, fewer than the rule asks; no better one is left. Bahrain lies 430 km from the training site Solar_Village. Verdicts are then drawn again from all days together, and are final.

Conditions of a day:

- direct Sun of level 2 within 30 minutes; Sun 15 to 40° high, so that the almucantar reaches beyond 80° from the Sun and a flat atmosphere will do;
- dust and smoke: depth at 440 nm at least 0.4, as in Giles, so that the class of the station is the class of the day;
- a band is judged only where depth times air mass is at least 0.2; otherwise the error of the depth alone exceeds 5 %;
- GSFC from November 1998 to November 2001 is left out of training: those depths serve the twilight.

## 6. Rings

Angle from the Sun: **3.2–6°, 6–10°, 10–30°**, 30–80°, 80–120°, beyond 120°. The first three are the aureole. 10–30° is the ring of the present defect; 3.2, 6, 30 and 80° are AERONET's own limits.

**Every ring is a cell with its own verdict. No mean over rings is computed for any decision.** 1 to 3.2° is computed in the compression and only reported: nothing here measured it.

## 7. Gates

### 7.1 Before anything: the tools

| | gate |
|---|---|
| spheres | our optics against a published table, 0.1 % |
| spheroids | from AERONET's sizes, index and share of spheres: its own phase function within 5 % in every ring, on training sites |
| transport by day | polarised; two independent codes within 1 % where both apply |
| transport in twilight | spherical; two independent codes within 2 % of luminance and 0.0015 in u'v', Sun to -8° |
| **ceiling** | the full description, on **training** sites, meets 7.3 against the almucantar. A cell where it does not is **not judged** for any form |
| **power** | after training, on training sites: with the days shuffled between the airs, A2 must fail 7.3. If it passes, the test cannot see and is not used |

If the twilight codes do not agree, 7.2 is judged by day only and that is said in the result.

### 7.2 Compression

The truth is the full description of a test site's day: AERONET's 22 sizes, index and spheres, with the heights of CALIOP's monthly profile for the place and the stratosphere of GloSSAC. Same transport, 16 bands of 25 nm.

| | measure | limit |
|---|---|---|
| radiance, by day | 95th percentile of the relative error, in each ring × air; Sun at 60, 30, 15, 5° | **5 %** |
| colour, by day | 95th percentile of Δu'v', the same cells | **0.004** |
| twilight | the same two, in each air; Sun at -2, -4, -6, -8° | **5 %, 0.004** |

The maximum is printed beside each. Where the radiance is below 1 % of the brightest point farther than 20° from the Sun, the error is taken relative to that 1 %.

Judged twice:

- **R**, with θ\*: the day numbers that fit this sky best;
- **I**, with θ̂: the day numbers from the three depths alone. For A0, A1, A2 and the tied A3t to A5t.

**R minus I is the price of not knowing**, free of any error of measurement.

**F, the floor without any form.** A form that fails I may only have a poor f. To say that *no* f could do it, pairs of days are compared, both with full descriptions, whose three depths agree within the error 0.01 / air mass. The particles of the second are given the depths of the first, so that only their kind differs, and both skies are computed. Whatever is computed from the three depths gives one answer for both; if the skies are 2δ apart, one of the two errors is at least δ. For each ring: the share of pairs with δ above 5 %, and the 95th percentile of δ. Each day is in one pair at most, the two are of different stations, pairs are made in the order of SHA-256. First on the training sites, later on the test sites. It has no gate: **it is the answer to the main question.** Fewer than 30 pairs: not stated.

### 7.3 Nature

Measured radiances at the test sites, 440 and 675 nm, at each instrument's exact wavelength. Per day and ring, e = the mean of ln(predicted / measured). A cell is air × ring × band.

| | measure | limit |
|---|---|---|
| **bias** | the median of e over the days, with its 90 % interval (days drawn anew, by site) | the **whole interval** within ±5 % |
| **spread** | share of days with \|e\| below 2u | at least 90 % |

5 % is what AERONET itself assumes for its radiances. u is the uncertainty of the day, put together of: lamp 3 %; the Sun's spectrum 2 %; depth 0.01 / air mass, carried through the form; ground albedo ± 0.05; pointing 0.1° ([Giles 2019](https://doi.org/10.5194/amt-12-169-2019)); the unevenness of that very scan (half the difference of its two sides); the transport's own error.

- **Height is not in u.** 1 to 3 km is a range of trial, not an error of measurement. The error is printed as it is, with the form's own height; beside it, apart, how it moves when the scale height is 1 and 3 km. If the verdict of a cell changes within that range, the cell is `INCONCLUSIVE`.
- **Clean air gives no passes.** A day counts in a cell only if the aerosol can be seen there: the measured radiance differs from that of air without aerosol by more than 2u.
- Fewer than 30 such days in a cell: `INCONCLUSIVE`, not `PASS`.
- An interval that lies across the limit: `UNDECIDED`, and undecided is not passed. After the one extension it becomes `INCONCLUSIVE`.
- **Verdicts are given for each air.** A form passes in an air if all of its cells there are `PASS`. An air with an `INCONCLUSIVE` cell and no `FAIL` is named "not validated".
- Tier 1 is judged on the almucantar and the principal plane; tier 2 is looked at on the principal plane alone. It shares the instrument's scale with what it was fitted to, so it speaks of the angle only.
- **Colour is not judged here.** A form that passes is "agreeing with nature in angle and brightness at 440 and 675 nm; colour not confirmed". Berlin is computed and printed without a verdict.

### 7.4 Twilight, once

Opened after everything else is committed, for **the chosen form only**.

20° above the Sun's azimuth, Sun from +1 to -9° in steps of 0.25°, for every day of GSFC with a level 2 depth from 29 December 1999 to 15 November 2001. The start, the purest point and the end of the purple light are the turning points of u', as Lee defines them. Their medians have to lie within one standard deviation of Lee's means:

| start | purest | end |
|---|---|---|
| -2.34 to -0.48° | -4.60 to -3.18° | -7.93 to -6.81° |

The air is taken as the same as far as the horizon and beyond, which it is not. So a failure **does not change the form and does not reopen the choice**: the form gets the status **`DAY ONLY`**. That is a limit of what was validated. A form with this status **does not replace the twilight of the program**, whatever it did by day.

## 8. Training

- On the training sites only: 40 days each, each of the five airs with the same weight, each ring with the same weight.
- Minimised: the squared error of ln(radiance) against the full description, with the day numbers from **tier 1**. The same for A1, A1α and A2.
- The laws of A3t to A5t are trained afterwards by the same measure, with the constants of A2 left as they are.
- The same 32 starting points and the same limits for all three. Limits of the index: AERONET's, 1.33 to 1.6 and 0.0005 to 0.5. Of the scale height: 0.5 to 5 km.
- The constants are **committed before the first test site is computed**.

## 9. The rule of stopping

**The simplest form that passes R, I and nature in tier 1 is chosen, and the ascent ends.** The order is A0, then A1 and A2 together, then A3t, A4t, A5t.

| R | I | nature, tier 1 | then |
|---|---|---|---|
| yes | yes | yes | **chosen** |
| yes | **no** | – | identification fails. It is written down, with F beside it, and **the ascent goes on** over the tied forms, which use the same three depths and nothing more |
| yes | yes | no | the kinds, the depths or the scale are not those of nature. Tier 2 tells which: if it agrees, the depths or the scale; if not, the kinds. The ascent goes on |
| no | no | – | the representation is not sufficient. The next form |
| no | yes | – | stop and find our fault |

- **Nature with gaps.** A form with no `FAIL` and with at least one air passed is chosen **for the airs in which it passed**. The others are listed as not validated.
- **Forms that need further observations** (free A3 to A5, tier 2) are a separate branch. They are reported, and never win over a form that needs only the Sun.
- **A tie of A1 and A2** is defined beforehand: both pass every gate, and in every cell they differ by no more than a tenth of the limit: 0.5 percentage points of radiance, 0.0004 of u'v'. Then A2 is taken, because its numbers are quantities of matter. Without a tie, the one whose worst cell is farther from its limit. The number of constants (11 against 12) decides nothing.
- **If no form up to A5t passes, the study ends with a negative result.** It says whether representation failed (which cells, and what they have in common: absorption, shape, heights, size) or recovery, and whether F forbids it to any function of the three depths. **No sixth number is added**, no new law, and no kind, ring, site or day is dropped to make a form pass.

If A0 passes every gate, the present sky is good enough and nothing is changed. After Kider that is not expected.

## 10. Order of work

Each step is a commit of its own before the next begins.

1. This file.
2. The tools and the convergence of the full description, 7.1.
3. The reading of AERONET's files, checked on training sites.
4. Training; F on the training sites; the constants committed.
5. **Only now the test sites:** compression, R, I and F.
6. Nature, tier 1; the one extension if needed; then tier 2.
7. The choice by section 9, written down.
8. Mixed air, one air left out, Berlin, Kider: reported.
9. The twilight, once.

The code that reads data refuses the names of the test, reserve and mixed sites until the file of constants is committed.

Heavy runs go to CI. Nothing in `src/` changes. The eye and the display take no part.

## 11. What may go wrong, seen beforehand

- **Spheroids.** The open set (MOPSMAP) has 9 GB packed and is under GPL 2; whether it fits a CI machine is not known. If it does not, or fails 7.1, the coarse kind takes the mean coarse phase function that AERONET gives at the **training** sites, for A1 and A2 alike.
- **Transport.** sasktran2 (MIT) promises polarised and spherical transport; that it holds with the Sun below the horizon is not proved. That is what 7.1 is for.
- **Index of thin air.** Below a depth of 0.4 at 440 nm level 2 gives no refractive index. The one of the same retrieval at level 1.5 is used. It is a weaker truth for town, country and sea.
- **Heights.** The full description has none of its own: CALIOP's are a month's mean over a wide cell. The compression in twilight is only as good as they are.
- **Many cells.** Up to 60 have to pass at once. That is hard on every form, and meant so.

## Amendments

**1, 2026-12-23, while the tools were checked.** Known then: the errors of the transport codes; 21 days of the training site GSFC against the full description. No form had been computed, no closed site opened.

- **The share of spheres** is empty in every row of AERONET's level 2 file. It is taken from the same retrieval in the level 1.5 file, as section 11 already says of the index in thin air. AERONET's own phase functions too: the level 2 file has holes from 104 to 140°.
- **The sky by day is computed over a flat ground.** Section 5 said that it will do. Random walks over a round one differ from it by up to 2 % with the Sun at 15°, away from the Sun; TOOLS.md has the numbers. In 7.3 this is part of the transport's own error; in 7.2 it is the same on both sides.
- **Training, section 8, left open** in which light the squared error is taken. Fixed here: 440, 550 and 675 nm, at the Sun of the day's own almucantar, at the angles of an almucantar and of a principal plane.

**2, 2026-12-23, after the gate on spheroids.** Known then: that gate, on all training sites; the 21 days of GSFC as in amendment 1. The ceiling had not been computed, no form trained, no closed site opened.

- **The gate on spheroids is not passed.** At the three sites of dust the ring beyond 120° is 4.1 to 7.2 % too bright (medians; the gate is 5 %). All other cells pass, 3.8 % at most. The gate stays where it is. TOOLS.md says what was checked: it is the two sets of kernels that differ, not our reading of them.
- **The full description** takes the phase functions and albedos that AERONET itself publishes for the same retrievals, at its four bands. Our optics only carry them to other wavelengths and give the polarisation. This is nearer to "AERONET's 22 sizes, index and spheres" than our own computation of them was, and is the same for every site, not only for dust.
- **The coarse kind of the forms**: section 11 names the way out, the mean coarse phase function of the training sites. Nothing is trained before that is settled.
- **Bonanza_Creek** has only 27 days that meet the conditions of section 5, read to the letter.

**3, 2026-12-24, rulings of the user after the ceiling.** Known then: the ceiling of both scans (TOOLS.md): 47 of 60 cells of the almucantar pass, 4 of 60 of the principal plane; that the two scans of one hour differ inside 10° from the Sun. F, the study of that difference and the twilight codes were still being computed. No form trained, no closed site opened.

- **Spheroids.** AERONET's own kernels (the spheroid package of GRASP) are to be taken. Their version, origin, licence and SHA-256 are written down, and the gate of 7.1 is tried again at the same sites, days, bands and angles, still 5 %. MOPSMAP stays beside it as an independent comparison. The mean phase function of section 11 is only a reserve: it would make dust and sea salt alike. If the original kernels fail too, the full description itself is in doubt; no optics is fitted.
- **One rule for both scans.** The principal plane is not left out. It has a ceiling of its own, by the same 7.3. A cell, of either scan, that the full description does not pass gives no verdict for any form; a cell that it passes judges every form. If no useful part of the plane is left, the result says in its status: **the independent angular check was not passed**. The almucantar alone is not independent, for AERONET fitted its particles to it.
- **Why the scans differ** is studied before any training: by the time between them, the angle, the Sun's height, the depth, the scans' own asymmetry, the geometry and the instrument's field of view. That study decides nothing by itself.
- **Cells keep their status.** Few days are not a pass. The ceiling shows that the chain of computation agrees with itself where it was tried, not that everything in it is right.
- **F comes before training.**

**4, 2026-12-24, our own spheroids, on the user's word.** Known then: amendment 3's list; that AERONET's kernels stand under a licence that lets neither them nor what is made with them be passed on, so they are used only as a reference on one machine; that beyond 3° from the Sun 97 to 99 % of dust's light in the training days is made by sizes x < 40; that the choice of the table changes the full description, once AERONET's own phase functions are in it, by 1.2 % (median) in any ring beyond 3°. The solver had been tried on a few single particles; its table had not been computed. No form trained, no closed site opened.

- **The table** is computed from Maxwell's equations by our own program (`tmatrix.rs`, `exact.py`): AERONET's published shapes and shares, exact up to x = 40, a described tail beyond. Nothing in it is fitted, neither to AERONET nor to another table.
- **Its own gates**, fixed here: spheres against Mie theory within 1e-6 in every element; energy kept within 1e-3 at every size, shape and real index without absorption.
- **The gate of 7.1 is tried with it unchanged:** same sites, days, bands, angles, 5 %. If it passes, it takes MOPSMAP's place everywhere, and the coarse kind of the forms is made with it. If it does not while the solver's own gates pass, the difference lies in AERONET's kernels or in the tail, and it is written down which; nothing is adjusted to pass.

**5, 2026-12-24, anomalous scans: a trained rule of quality control.** Known then: amendment 4's list; the ceiling of the plane with and without an earlier form of this rule, which used the computed sky as a carrier and is given up for that. It is **trained on the training sites and was not foreseen by this file**; the threshold of 20 % was chosen after looking at them, and the user fixed it. The cause of the anomalies is not established, so they are not called broken. No form trained, no closed site opened.

- **What is compared:** the raw principal plane and the raw almucantar of the same hour, in one band. No computed sky, no retrieved particle and no form takes part (`tools/anomaly.py`).
- **At each point** of the plane from 10 to 30° above the Sun: ln(plane / almucantar at the same angle, between its points linear in ln of the angle), less what light scattered once gives for the two directions, ln[ m e^(-t m0) (1 - e^(-t (m - m0))) / (t (m - m0)) ], m0 and m being the air masses of the Sun and of the view, and less ln of the ratio of the two moments' whole depths. The depth that dims is t = 0.59 x particles + 0.96 x air, the particles' from the direct Sun at each scan's own time.
- **The two numbers** are trained on all 15 training sites with a robust loss. Without any one of the sites they are 0.57 to 0.62 and 0.95 to 0.98.
- **The scans' distance** is the median over these points, at least three of them. The band-scan of the plane is anomalous if it is beyond **20 %** (|ln| > 0.20) or not known. Both bands are judged apart.
- **The same everywhere:** all sites, airs, bands and forms, and the test sites. Neither the numbers nor the threshold are changed any more. The almucantar is never left out by it.
- **Nothing is thrown away:** raw files stay; every result of the plane is published before and after, and at 15, 25 and 40 %.

**6, 2026-12-24, the twilight codes do not pass 7.1** (TOOLS.md). As that section foresees, 7.2 is judged by day only; 7.4 is not carried out, its data stay unused, and a form that is chosen has the status `DAY ONLY`.

**7, 2026-12-24, what the table of spheroids has to show, on the user's word; two faults mended before it was made.** Known then: amendment 6's list; some sixty single particles computed while the solver was being tried. The first run of the table was stopped, and nothing of it was read, because two settings of the solver were found wrong. The averaging took too few turns: one shape was 6.5 % off exactly straight back, and less than 0.2 % elsewhere. And there were too few waves for dense, slender particles: at 3 : 1, x = 40, n = 1.6 the matrix T was off its symmetry by 3 %, while energy was kept within the gate of amendment 4, for its error is the square of that. The sum over turns is now exact, and the number of waves follows from reciprocity. No table had been compared with anything.

- **Names.** `tmatrix.rs` is a numerically exact solver. The table is a **hybrid** (`hybrid.py`): the solver up to x = 40, an approximate tail above. The table as a whole is not called exact.
- **Every particle of the table** (56 indices x 18 shapes x 54 sizes): reciprocity, the distance of T from its transposed over T, within 1e-3; the optical theorem, extinction by the averaged amplitude straight on against the trace of T, within 1e-5; energy within 1e-3 where nothing is absorbed. Every mixture of the shapes: what symmetry asks of light sent straight on and straight back, within 1e-4 of P11.
- **Order.** All 18 shapes one by one, at the table's x of 2, 10, 27 and 40, indices 1.32, 1.60, 1.52 + 0.003i, 1.60 + 0.08i: two more waves, and half as many points again on the surface. Extinction and scattering change by no more than 1e-4, any element in any direction by no more than 1 % of P11 there; in the mixture of the shapes by no more than 0.1 %.
- **Absorption**, for the absorbing ones among them: extinction less scattering against the energy that flows in through the surface, from the field inside. Within 1e-4 of the extinction.
- **Another author's program**, the public one of Mishchenko (NASA GISS), for single spheroids; x, length along the axis over width across it, index: 5, 2, 1.5; 5, 1/2, 1.5 + 0.01i; 10, 1.6, 1.53 + 0.003i; 10, 1/1.6, 1.33; 3, 3, 1.6; 3, 1/3, 1.4 + 0.05i; 20, 1.4, 1.6 + 0.003i; 20, 1/1.4, 1.5. Extinction and scattering within 1e-3; every element within 0.5 % of P11 at every angle that it gives.
- **Another method**, discrete dipoles (ADDA): 5, 1/2, 1.5 and 5, 2, 1.5 + 0.02i. Extinction and scattering within 1 %, P11 within 3 % in every ring.
- **The joint at x = 40 and the tail**, against exact solutions that the table does not use, at the indices 1.52 + 0.003i, 1.44 + 0.001i, 1.60, 1.52 + 0.018i: all shapes at x = 44.3; the shapes up to 2.2 : 1 also at 48.9, 54.1 and 59.8, against a tail made from the same shapes. Extinction within 1 %, scattering within 2 %, P11 within 10 % in every ring. **What decides:** the tail's share of the light, with the training days' own sizes, times what it was found to be off, is no more than 1 % in any one of the 307 directions, at 440, 675 and 870 nm.
- **Between the nodes** of the table: three indices halfway, 1.46 + 0.0018i, 1.54 + 0.0055i, 1.58 + 0.0125i, computed exactly, with the days' own sizes: within 0.5 % in every ring, 2 % in any direction.
- **Then the gate of 7.1**, unchanged: same sites, days, bands, angles, 5 %.
- **To the letter** all this is `tools/kernel.py`, written before anything of it was run: a ring is judged by the mean of ln of the ratio, as in 7.1, over the rings of section 6; the days are those that 7.1 takes; the tail's share and its error belong to the same index, the error being the largest of the sizes tried.

| the checks above | 7.1, 5 % | |
|---|---|---|
| passed | passed | the table is taken in MOPSMAP's place everywhere |
| passed | not passed | the assumptions and approximations behind the difference are studied; nothing is adjusted to pass |
| not passed | either | the table is not taken |

AERONET's own kernels are a witness, not the truth; and ours have no advantage for being ours.

Accepted by the user in the same ruling, and closed: the rule of amendment 5 with its 14 cells, without making up for the fifteenth; `DAY ONLY`; no finer grid in twilight. Still held: training, and the closed sites.

**8, 2026-12-24, the order and the digits of the solver; F by stations.** Known then: what the checks of amendment 7 gave with the old order (CI 51468295785, 51468877382). Mie, the public program, discrete dipoles, absorption, and the order at three of four indices passed; at 1.60 without absorption two more waves changed extinction or scattering by 1.2e-4, and the gate is 1e-4. Of the references of the tail those at x 49 to 60 were off reciprocity by 1.2e-3 to 2.1e-2, and at x 44.3, 1.60, by 2.6e-3; the gate is 1e-3. Known too: the protocol of a whole table by the old order (CI 51465907793); a trial with more waves (CI 51471184763), in which the error of the slenderest particles fell and then grew again, for the 64 digits of fours ran out; F of one station within the hour; a diagnostic outside this file (below). **Not known:** any comparison of our table with AERONET, the error of the tail, F between stations. No form trained, no closed site opened.

- **Why it may be changed.** This is numerical convergence; the equations, shapes, shares, sizes and indices stay. **No gate moves and no particle leaves a list.**
- **Waves.** To the number of `tmatrix.rs` at `a923b64` is added, with s = length over width, the longer by the shorter: for long shapes 1 + 4.5 (s - 1)^0.7 max(x - 24, 0) / 16; for flat ones 4.5 (s - 1)^0.7 max(x - 40, 0) / 16. It was drawn from the protocol so that reciprocity comes to 1e-6 or better at every size up to 60. That is what the formula aims at; the gate stays 1e-3.
- **Digits.** Lost are waves x log10 s. Pairs of doubles (32 digits) are used below 28 lost, before it was 31, where the protocol shows their noise; fours (64) below 64; from there on a **third level, sixes** (96). The order is never lowered to save digits.
- **The third level is checked first:** its sums and products against exact fractions, on random numbers with and without cancellation, within 1e-90 of the larger operand; and whole particles for which fours have digits to spare, by both, to the last digit that is printed.
- **Then ten particles,** before the table: the six worst of the old table (x 40.07; 2.6, 2.8 and 3 : 1; indices 1.60 and 1.56), the worst where pairs gave way to fours (24.30, 1 : 2.8, 1.52), and the three worst references (44.28, 3 : 1; 59.77, 2 : 1 and 2.2 : 1; 1.60). Each by the rule and with 4 and 8 waves more. Asked: reciprocity by the rule at most 3e-6; with more waves it does not grow, unless it is under 1e-9; extinction and scattering change by no more than 1e-5. If not, the formula or the digits are mended, and that is written here before the table is made.
- **Mended on 2026-12-24, before the table.** Known then, from the ten (CI 51557834729): the third level passed its checks; 40.07, 2.6 : 1, at 1.60 and 1.56, and 24.30, 1 : 2.8, passed; the references at 59.77 did not: 2 : 1 gave 8.1e-6 and 2.2 : 1 gave 2.8e-5 by the rule, where 3e-6 was asked. With 4 and 8 waves more they fell to 2.0e-7 and 2.7e-9, and to 7.2e-7 and 1.1e-8: the waves were too few, the digits were enough. (While the error is large it falls by 0.2 to 0.3 of a decade for a wave, not by the 0.4 on which the formula was drawn.) The other five were still being computed. For long shapes 0.25 max(x - 41, 0) waves are added: 5 at 59.77, 1 at 44.28, none in the table itself, which ends at 40.07. The three references of the ten are computed again, by the new rule and with 4 and 8 waves more, and the same is asked of them. What they gave before stays on record.
- **Then everything again:** the table, and every check of amendment 7, those that had passed too. The old numbers stay on record beside the new. The old table is not used and not compared with anything.
- **The tail is not checked until its references converge.** One reference over 1e-3, and the table is not taken.
- **F between stations** is computed as section 7.2 says; pairs, Suns, bands and rings are as they were. Only the fetching changes: every station by itself, a year at a time, each answer kept as soon as it is there, and taken up again after a failure. Pairs are made when all 15 stations are there, and not before. It is computed with MOPSMAP's table, and again with ours if that is taken. For every ring: median, 95th percentile, share above 5 %.
- **Outside this file, and deciding nothing:** a comparison of the light of the particles alone, before transport, on days with the same spectrum of extinction; measurements of time and memory of the runs.

**9, 2026-12-24, the ends of AERONET's sizes, on the user's word.** Known then: stage 1 of K3 ([K3.md](K3.md)): AERONET counts all 22 sizes in full, we counted the first and the last by half; its published volumes, radii and widths come out exactly only in the full count, for all 130 871 retrievals. For 120 retrievals of spheres the ends are worth 0.02 % of extinction in the median and 1.6 % at the most, under 0.1 % and 4.7 % of the far rings. 7.1 with the old ends: 7.8 % with our table. **Not known:** what the ends are worth for dust. No form trained, no closed site opened.

- **Why it is changed:** because the definition says so. Not because of its size, and not to pass 7.1.
- **What is changed** (`truth.py`): the 22 numbers are triangles in ln r, the first and the last too. They now reach to 0.038 and 19.7 um, where they stopped at 0.05 and 15. The points of the sum are laid on the 22 radii, 14 steps from one to the next, so that the volume is AERONET's sum to the last digit. The same in the weights of the days for the tail (`tools/kernel.py`).
- **Beyond the last size of a table.** At 440 nm 19.7 um is x = 281; our table ends at 242, MOPSMAP's at 255. For what lies beyond, the cross-section of a volume falls as 1 / x, as it does for all large particles, and the angles are those of the last size. If the days had equal volume at all sizes this would touch 0.7 % of it. Nothing else beyond the tables is made up.
- **What is not changed:** index, share of spheres, radii, the tables, the forms (their grid stays), the gate.
- **Then 7.1 for spheroids again:** the same training sites, days, bands, angles, 5 %; with our table, with MOPSMAP's, and on one machine with AERONET's own kernels, whose numbers stay there. Before and after are both published.
- **What may follow.** If it passes with our table, the table is still not accepted, for the checks of its tail and its nodes did not pass (amendment 7). If it does not, the difference stays open for the later stages of K3. Nothing further is adjusted.
- **K1 is judged by the code as it was** (commit `49dcdb7`), so this cannot move it.
- **F and the ceilings stand with the old ends** and say so, until they are computed again. That is not done here.

**10, 2026-12-24, the borders of the research, on the user's word.** Known then: amendment 9's list; 7.1 with the ends mended, 8.4 %; all of K1 but its discrete dipoles, passed; [K3_CHAIN.md](K3_CHAIN.md) with its result. No form trained, no closed site opened.

**What has to be shown is that a model is sufficient, not that the subject is exhausted.** Every stage that is left has a condition on which it stops:

| stage | it stops when |
|---|---|
| K1 | the discrete dipoles are there and the verdict is given |
| K3a | one bounded cycle on what is left of the difference has been run |
| K3b | the documents have been read and the dipoles' result is known. GRASP is not reconstructed |
| K2 | tail and nodes pass their old gates |
| F | it has been computed again with the mended kernels |
| A0 to A5 | the least description that suffices is chosen by section 9 |
| validation | the final verdict is given. Then the research ends |

- **K3 gets two hours of active work, from 13:45 to 15:45 UTC of this day.** That is a budget and no forecast. If the cause is not found by then, the rest is written down as a rest, and the work goes on with K2.
- **The rule of all studies from now on** ([lab/README.md](../README.md)): one goes on only as long as its outcome can change a decision about what is built.
- **The 5 % of 7.1 stays, and so does what it said.** A table that is not accepted is not called accepted. Should 7.1 turn out to test agreement with somebody else's inversion and not what is physically true, that is shown apart, and an independent criterion is laid down **before** any new experiment.
- Training, and opening the closed sites, still wait for the user's word when their turn comes.
