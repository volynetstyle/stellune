# Pre-registration: the least description of the aerosol

**DRAFT of 2026-12-23. Not in force until the user approves it.** Until then: no comparison of forms, no fit, no twilight computed.

The question is in [QUESTION.md](QUESTION.md), the evidence in [EVIDENCE.md](EVIDENCE.md). After approval this file is changed only by dated amendments at its end, each saying what was already known when it was made. A gate is never moved after its result.

## 1. What is asked

1. **Representation.** How few numbers of a day reproduce the sky of a full description of its aerosol?
2. **Information.** Are two numbers taken from the direct Sun enough to know how the aerosol scatters by angle?
3. **Nature.** Does the sky predicted so agree with the measured one, at sites the constants have never seen?

A "no" to any of them is a result. The second is the one most likely to be "no".

## 2. What is known already

Said here so that it is not later taken for a discovery.

- Stellune's present sky is 31 to 46 % too bright at 10 to 30° from the Sun against Kider, one day of unknown aerosol.
- Lee and Hernández-Andrés 2003 has been read, numbers included. The twilight is not unseen; it is **unused**.
- Of the test sites below only the number of days and scans is known. No radiance of theirs was looked at. Of the training sites, a day and a week of GSFC were looked at for evenness.

## 3. The forms

Numbers **of a day** are counted; constants are the same for the whole world.

| | day | particles | constants to train |
|---|---|---|---|
| **A0** | depth | Stellune's of today | none |
| **A1** | depth, Ångström exponent | one mixture, always the same | 12 |
| **A2** | depth of the fine kind, depth of the coarse kind | two kinds | 11 |
| **A3** | A2 + absorption of the fine kind | as A2 | none new |
| **A4** | A3 + depth of the stratosphere | + droplets of sulphuric acid, from the literature | none new |
| **A5** | A4 + scale height of the lower layer | as A4 | none new |
| *A1α* | *as A1* | *the mixture follows the exponent* | *13* |

- The two kinds: lognormal. Fine: radius, width, real and imaginary index; spheres (4). Coarse: radius, width, real index, imaginary index at 440 and from 675 nm on, share of spheroids (6). With the scale height of the layer, 11.
- **A1 is made of the same two kinds**, mixed in one trained ratio (12). Its extinction follows the day's exponent; its phase function and albedo do not. So neither form has more freedom in training, but for the ratio.
- *A1α* is a control and never a candidate. It lets the mixture depend on the exponent by a trained curve, with no physics in it. If it does as well as A2, then the gain of A2 is that it uses its two numbers for the angle too, and not that its kinds are matter.
- A3 to A5 keep the constants of A2. Nothing is trained again.
- Air, ozone and ground are the same for all forms and given from outside.

## 4. The same information for every form

**Tier 1, the direct Sun.** Depths at 440, 675 and 870 nm, version 3, level 2, and nothing else. All sites have them.

- A0: the depth at 550 nm, from the straight line below.
- A1, A1α: least squares of ln(depth) on ln(wavelength).
- A2: least squares of the same three depths by the two extinction curves, neither below zero.
- Weights in all: 0.01 / air mass, the error of the depth.

**Tier 2, the direct Sun and the almucantar.** The day numbers of A1, A2 and A3 are fitted to both, by one rule and with one weighting.

Forms are compared **only within a tier**. No form is given the inversion's sizes, index or fine and coarse depths of a test day. A3 to A5 cannot be had from the direct Sun, so they have no tier 1.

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
| **power** | with the days shuffled between the airs, A2 must fail 7.3. If it passes, the test cannot see and is not used |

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

- **R, representation:** the day numbers are those that fit this sky best;
- **I, information:** the day numbers come from the depths of tier 1 alone. For A0, A1, A2.

**R minus I is the answer to question 2**, free of any error of measurement.

### 7.3 Nature

Measured radiances at the test sites, 440 and 675 nm, at each instrument's exact wavelength. Per day and ring, e = the mean of ln(predicted / measured). A cell is air × ring × band.

| | measure | limit |
|---|---|---|
| **bias** | the median of e over the days, with its 90 % interval (days drawn anew, by site) | the **whole interval** within ±5 % |
| **spread** | share of days with \|e\| below 2u | at least 90 % |

5 % is what AERONET itself assumes for its radiances. u is the uncertainty of the day, put together of: lamp 3 %; the Sun's spectrum 2 %; depth 0.01 / air mass, carried through the form; ground albedo ± 0.05; scale height 1 to 3 km; pointing 0.1° ([Giles 2019](https://doi.org/10.5194/amt-12-169-2019)); the unevenness of that very scan (half the difference of its two sides); the transport's own error.

- An interval that lies across the limit is **undecided, and undecided is not passed**. The next 40 days in the fixed order may be added, once.
- Fewer than 30 days in a cell: not judged. Likely for the sea, where the air is clean.
- Tier 1 is judged on the almucantar and the principal plane; tier 2 on the principal plane alone. Tier 2 shares the instrument's scale with what it was fitted to, so it speaks of the angle only.
- **Colour is not judged here.** A form that passes is "agreeing with nature in angle and brightness at 440 and 675 nm; colour not confirmed". Berlin is computed and printed without a verdict.

### 7.4 Twilight, once

Opened after everything else is committed, for **the chosen form only**.

20° above the Sun's azimuth, Sun from +1 to -9° in steps of 0.25°, for every day of GSFC with a level 2 depth from 29 December 1999 to 15 November 2001. The start, the purest point and the end of the purple light are the turning points of u', as Lee defines them. Their medians have to lie within one standard deviation of Lee's means:

| start | purest | end |
|---|---|---|
| -2.34 to -0.48° | -4.60 to -3.18° | -7.93 to -6.81° |

The air is taken as the same as far as the horizon and beyond, which it is not. So a failure **does not change the form and does not reopen the choice**: the form is then named "by day only", and no claim is made of the twilight.

## 8. Training

- On the training sites only: 40 days each, each of the five airs with the same weight, each ring with the same weight.
- Minimised: the squared error of ln(radiance) against the full description, with the day numbers from **tier 1**. The same for A1, A1α and A2.
- The same 32 starting points and the same limits for all three. Limits of the index: AERONET's, 1.33 to 1.6 and 0.0005 to 0.5.
- The constants are **committed before the first test site is computed**.

## 9. The rule of stopping

**The simplest form that passes every gate that applies to it is chosen, and the ascent ends.** Simpler means fewer numbers of a day, then fewer constants. A0, A1 and A2 are always all carried through; A3 is begun only if neither A1 nor A2 passes R. If A1 alone passes, it is A1. If both pass, both are reported and the one with fewer constants is taken: that is A2, by one, and it is said here so that nobody has to be surprised by it.

| R | I | nature, tier 1 | nature, tier 2 | then |
|---|---|---|---|---|
| yes | yes | yes | – | **accepted** |
| yes | **no** | any | yes | **Two numbers describe the sky, but the direct Sun does not give them.** A negative answer to question 2. No ascent: richer forms need still more information. Whether such a form serves the program, with its numbers from a climatology, is the user's decision |
| yes | any | no | no | the kinds are not those of nature at the test sites. Stop; say in which air and ring |
| yes | yes | no | yes | the description is right and the depths or the scale are not. Stop; look at the uncertainties, not at the form |
| **no** | – | – | – | the next form |

A3 is judged by R and tier 2. A4 and A5 have no measurement that could confirm their extra number: at best they are "sufficient, not confirmed in nature".

**If A5 fails R, the study ends with a negative result.** It then names the cells that failed and what they have in common: absorption, shape, heights or size. **No sixth number is added.** Nor is a kind, a ring, a site or a day dropped to make a form pass.

If A0 passes every gate, the present sky is good enough and nothing is changed. After Kider that is not expected.

## 10. Order of work

Each step is a commit of its own before the next begins.

1. Approval of this file.
2. Tools and 7.1, on training sites and tables.
3. Training; the constants committed.
4. Compression at the test sites: R and I.
5. Nature, tier 1, then tier 2.
6. The choice by section 9, written down.
7. Mixed air, one air left out, Berlin, Kider: reported.
8. The twilight, once.

Heavy runs go to CI. Nothing in `src/` changes. The eye and the display take no part.

## 11. What may go wrong, seen beforehand

- **Spheroids.** The open set (MOPSMAP) has 9 GB packed and is under GPL 2; whether it fits a CI machine is not known. If it does not, or fails 7.1, the coarse kind takes the mean coarse phase function that AERONET gives at the **training** sites, for A1 and A2 alike.
- **Transport.** sasktran2 (MIT) promises polarised and spherical transport; that it holds with the Sun below the horizon is not proved. That is what 7.1 is for.
- **Index of thin air.** Below a depth of 0.4 at 440 nm level 2 gives no refractive index. The one of the same retrieval at level 1.5 is used. It is a weaker truth for town, country and sea.
- **Heights.** The full description has none of its own: CALIOP's are a month's mean over a wide cell. The compression in twilight is only as good as they are.
- **Many cells.** Up to 60 have to pass at once. That is hard on every form, and meant so.

## Amendments

None.
