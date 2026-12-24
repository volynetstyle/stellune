# The tools, gate 7.1

Checked before any measured day is read. Each line can be run again with the script named.

| | gate | found | |
|---|---|---|---|
| spheres | 0.1 % | the ten cases of Wiscombe's table to the printed digits; both kinds of particles against miepython within 5e-10 | **passed**, `tools/spheres.py` |
| transport by day, without polarisation | 1 % | sasktran2 against PythonicDISORT: 0.65 % at 48 streams, 0.44 % at 64, in the worst ring | **passed**, `tools/day.py 48` |
| transport by day, polarised air | 1 % | against the tables of Natraj and Hovenier: sasktran2 0.52 %, our random walks 0.64 % with 0.5 % of noise. Without polarisation 15.5 % | **passed**, `tools/polarised.py` |
| transport by day, polarised haze, flat | 1 % | sasktran2 against the walks at 440 and 675 nm: Sun 40° 0.23 % (675 nm only), 15° 0.37 %, 5° 0.95 % | **passed**, `tools/hazy.py` |
| the same, round Earth | – | Sun 40° 1.0 %, 15° 1.5 %, 5° 3.9 % (675 nm only): sasktran2 takes the multiply scattered light from a flat sky | not a gate; part of the error of a flat sky |
| **spheroids** | 5 % in every ring | medians against AERONET's own phase functions, 15 sites, 40 days each: 3.8 % at most, but 4.1 to 7.2 % beyond 120° at Banizoumbou, Dakar and Solar_Village. With the ends of the sizes in full (amendment 9) 7.3 % at most | **not passed**, `tools/describe.py` |
| **the exact solver**, `tmatrix-fast.rs` | [K1.md](K1.md) | 320 of 320 checks, x up to 40, and to 60 for shapes up to 2.2 : 1. From 45 digits lost on nothing from outside confirms it | **accepted**, `tools/k1.py` |
| **our own table of spheroids** | amendments 4, 7 and 8 | the exact solver passes every check of its own; the hybrid table fails 12 of 94 and is 7.8 % off AERONET in the worst ring, 8.4 % with the ends of the sizes in full (amendment 9, [K3.md](K3.md)) | **not accepted**, see below, `tools/kernel.py`, `tools/describe.py` |
| the fast engine, `skylight.py` | 1 % | against the walks, polarised haze, 440 nm, Sun 25°: 0.5 % at most, noise 0.4 %; the one direction that was 1.1 % off is 0.2 to 0.3 % off with twelve times the walks | **passed** |
| **ceiling, almucantar** | 7.3 | 60 cells: 47 pass, 1 fails, 1 undecided, 11 have fewer than 30 days | **1 cell is not judged**, `tools/ceiling.py`; before amendment 9, not repeated |
| **transport in twilight** | 7.1 | up to 3.1 % at -4°, 2.2 % at -8°; gate 2 % | **not passed: `DAY ONLY`**, see below |
| **ceiling, principal plane** | 7.3 | 60 cells: 5 pass; 14 without anomalous scans | cell by cell, see below, `tools/cells.py`; before amendment 9, not repeated |

## The ceiling

The full description against the measured almucantar, absolute radiance, 587 days of 15 training sites. Median of ln(computed / measured), %:

| air, nm | 3.2–6° | 6–10° | 10–30° | 30–80° | 80–120° | >120° |
|---|---|---|---|---|---|---|
| dust 440 | -3.4 | **-6.1 fails** | +2.6 | +0.7 | -4.6 | -3.8 |
| dust 675 | -0.0 | -2.8 | +2.1 | +3.0 | -2.7 | -3.6 |
| smoke 440 | -0.2 | +0.2 | +0.5 | +1.3 | -0.6 | -1.2 |
| smoke 675 | +1.0 | +1.1 | +1.0 | +1.0 | +0.2 | -1.7 |
| town 440 | -0.5 | -0.3 | +0.4 | -0.0 | -1.6 | -1.5 (24 days) |
| town 675 | -0.2 | -0.2 | +0.1 | +0.4 | -1.4 | -3.8 undecided |
| country 440 | -0.9 | -0.5 | +0.0 | -0.1 | -1.9 | -0.5 (18 days) |
| country 675 | +0.6 | +0.7 | +1.1 | +0.1 | -2.7 | -4.5 (27 days) |
| sea 440 | -0.9 | +1.3 | -2.2 | -1.2 | -4.2 (23 days) | -7.7 (2 days) |
| sea 675 | +1.2 | +1.1 | -1.4 | -2.6 | +0.6 | -3.2 (all of the row 13 to 25 days) |

AERONET's sizes were fitted to these very almucantars. So this shows that our chain of files, units, Sun, gases and transport agrees with theirs in the 47 cells of 60 (78 %) that passed. It is **not** an independent proof of the description, nor of every file and unit. The other cells keep their status.

## The two scans of AERONET do not agree near the Sun

`tools/scans.py`: the error of the principal plane less that of the almucantar of the same hour, with one description of the air for both, so that the description cancels. All sites, median, %:

| | 3.2–6° | 6–10° | 10–30° | 30–80° | 80–120° | >120° |
|---|---|---|---|---|---|---|
| 440 nm | **+5.6** | +2.0 | -0.8 | -1.5 | -1.5 | -0.4 |
| 675 nm | **+9.6** | **+5.7** | +0.3 | -0.0 | -0.6 | +0.0 |

### Where it is, and where not

`tools/plane.py`, 1009 pairs of scans at all 15 sites, 621 of them with depth times air mass from 0.2 on. The plane less the almucantar, median, %; the plane with the depth of its own time:

| | 6° below the Sun | 3.5° below | 3.5° above | 6° above | 8° | 10° | 20° | 60° | 100° |
|---|---|---|---|---|---|---|---|---|---|
| 440 nm, all | +5.0 | +7.8 | +4.7 | +1.9 | +0.9 | +0.1 | -0.5 | -1.8 | -1.5 |
| 675 nm, all | +10.3 | +14.3 | +7.2 | +4.9 | +2.5 | +1.4 | +0.5 | -0.8 | -1.1 |
| 675 nm, Banizoumbou | +16.9 | +18.0 | +5.9 | +4.1 | +1.6 | +0.3 | +2.0 | +0.7 | +0.3 |

It is in the aureole, it is greater below the Sun than above, and it is greatest for coarse particles, whose light falls most steeply. From 10° on the scans agree within 2 %.

| what was tried | found |
|---|---|
| our optics and transport | not the reason: without any model, where the Sun moved by less than 1.5°, the almucantar is still brighter by 2 to 4 % (440 nm) and 7 to 9 % (675 nm) at 3.5 to 5°, for dust by 5 to 7 and 10 % |
| time between the scans, the Sun's way, change of depth | no: rank correlations from -0.15 to +0.04 over all sites, -0.20 to -0.03 within a site |
| the Sun's height, depth | weak: +0.08 to +0.21, and none within a site |
| unevenness of the almucantar | +0.26 to +0.28 over all sites, +0.03 to +0.09 within a site |
| how steeply the light falls | the strongest: +0.42 to +0.54 over all sites, +0.17 to +0.22 within a site; Ångström's exponent -0.32 to -0.47 |
| angles in AERONET's files | the almucantar's are those of the geometry, to the last digit |
| the instrument's two channels, both at +6° | agree: +0.3 and -0.0 % |
| pointing off along the plane | one offset a scan explains 7 to 9 %; medians -0.07 and -0.11°. In a few afternoons it seems to turn its sign, as a Sun followed too late would; 3 sites, 40 scans, not enough to say |
| spread by the field of view, or pointing off to the side | would need 1.6 to 1.9°, more than an instrument that finds the Sun by itself can have |

So the part that is not even about the Sun has a likely cause, and the greater, even part **has none that was found**. Raw planes are given out by AERONET as "unscreened", and it took its own retrievals from them out of the archive because they disagreed with those from almucantars ([IRS 2012](https://meetingorganizer.copernicus.org/IRS2012/IRS2012-360-1.pdf)).

### Anomalous scans

Some raw planes are off as a whole, by a factor of two and more: some 3 to 15 times too dark (Mongu on six days, instruments 11 and 152; Tahiti, instrument 93), others 2 to 8 times too bright and more so in the red. Why is not established.

They are found by a rule trained on the training sites (amendment 5, `tools/anomaly.py`), which compares the two scans of an hour at 10 to 30° and takes off only what light scattered once in the measured depth would make. No computed sky takes part. An earlier rule did use one; it is given up.

| 1009 pairs of scans, each station by the numbers trained without it | |
|---|---|
| distance of the two scans, median | -1.0 % |
| 25th to 75th percentile | -4.5 to +3.8 % |
| 5th to 95th percentile | -14 to +22 % |
| median by depth: below 0.15, to 0.5, to 1, above | -0.8, -1.3, -1.5, -4.9 % |
| beyond 20 % | 90; with the final numbers 80 |

### The ceiling of the plane, cell by cell

By the same 7.3 as the almucantar (`tools/cells.py`):

| scans left out | how many | pass | fail | few days | undecided |
|---|---|---|---|---|---|
| none | 0 | 5 | 45 | 9 | 1 |
| beyond 40 % | 47 | 12 | 38 | 9 | 1 |
| beyond 25 % | 68 | 13 | 36 | 9 | 2 |
| **beyond 20 %, the rule** | **80** | **14** | **34** | **10** | **2** |
| beyond 15 % | 125 | 20 | 27 | 11 | 2 |

The fourteen, which judge every form: dust 440 at 30–80°; smoke 440 at 6–80° and 675 at 10–120°; town 440 at 30–120°; country 440 at 10–30° and 80–120°; sea 440 at 3–10° and 30–80°. One cell passes with all scans and not by the rule: dust 675 at 80–120° (90 of 100 days, then 89 of 99; the limit is 90 %).

Within 6° of the Sun the plane judges nothing but sea at 440 nm, whatever the threshold.

## Why the spheroids do not agree

Where the particles are spheres the same code gives AERONET's phase functions within 2.4 %. Where nine tenths are spheroids and most of them large, ours are about 2 % too dark at 30 to 60° and 5 to 7 % too bright from 110 to 170°, at all four bands alike (Banizoumbou). Checked, and not the reason:

- the whole of the shapes was found in the archive, for every index; the phase functions have a mean of 1 within 0.5 % up to size parameter 130, 1.8 % at 260;
- sizes are taken as those of the sphere of equal volume; the extinction agrees within 2 %, while the other reading would shift it by about 5 %;
- the shares of the shapes in MOPSMAP are those of the original (as in NASA's [GEOSmie](https://github.com/GEOS-ESM/GEOSmie)), put on its grid: 0.076, 0.121, 0.123, 0.124, 0.121, 0.115, 0.109, 0.102, 0.109 against 0.080, 0.119, 0.122, 0.123, 0.121, 0.115, 0.108, 0.102, 0.109.

What is left, by exclusion and not proved, is the kernels themselves: MOPSMAP's and Dubovik's were computed apart, for large particles by different versions of geometric optics. AERONET's own are given out by GRASP after signing in, under a licence that lets neither them nor what is made with them be passed on. They were fetched later and are used on one machine only, as a witness; nothing of them is in this repository.

## Our own table of spheroids: the verdict

24 December 2026, by amendments 7 and 8, no gate moved. Checks: CI 51563807692; table: CI 51563815085. **Not accepted.** F was not computed with it, as amendment 8 says.

**What passed: the exact solver.** All 54 432 particles up to x = 40, worst case:

| | found | gate |
|---|---|---|
| energy, nothing absorbed | 3.2e-12 | 1e-3 |
| reciprocity | 1.8e-6 | 1e-3 |
| straight on, optical theorem | 4.1e-6 | 1e-5 |
| more waves and points, any element over P11 | 4.3e-6 | 1e-2 |
| absorption, by the field inside | 4.4e-9 | 1e-4 |
| Mishchenko's program, eight particles, any element | 1.2e-3 | 5e-3 |
| ADDA, two particles, P11 in a ring | 1.9 % | 3 % |
| references of the tail, x 44 to 60, reciprocity | 4.0e-6 | 1e-3 |

**What failed: the hybrid around it.**

| | found | gate |
|---|---|---|
| tail, scattering | 1.9 to 4.8 %, three of four indices fail | 2 % |
| tail, P11 in a ring | 8, 11 and 14 %; at 1.52 + 0.018i about half the light is missing backwards; three of four indices fail | 10 % |
| tail, share of the light times error (decides) | 8 to 11 %, at 3° from the Sun and 440 nm, or straight on | 1 % |
| between the nodes, P11 in a ring | 0.73 % at 1.54 + 0.0055i, 0.51 % at 1.58 + 0.0125i; 0.30 % at 1.46 + 0.0018i | 0.5 % |
| 7.1, against AERONET, median of a ring | 7.8 %, beyond 120° at Banizoumbou, 440 nm; beyond 5 % at Dakar and Solar_Village too | 5 % |

**Where the 5 % is lost** (a diagnostic, it decides nothing). For sizes below x = 40 our table and MOPSMAP's, two programs made apart, agree within 0.2 % in every ring at the three dust stations. Both are 3 to 7 % brighter than AERONET beyond 80°. At 675 nm the sizes above 40 give about 1 % of the light, so the tail cannot be the reason there; at 440 nm they give 2 to 5 % and add to it. So most of the difference lies in AERONET's kernels or in how they are used, and a better tail alone need not bring 7.1 below 5 %.

**The tail counts for more than was thought.** On the median day the sizes above 40 give 2 to 5 % of the light of dust beyond 3° at 440 nm. On the worst of the 600 days it is 31 % at 3°; above 60 it is 10 to 17 %, above 90 about 5 %.

## The twilight codes do not agree well enough

sasktran2 (successive orders) against random walks over the round Earth, 550 nm, eight directions, largest difference:

| layers, columns, directions in and out | Sun -2° | -4° | -6° | -8° |
|---|---|---|---|---|
| 0.5 to 2 km, 17, 302, 590 | 1.8 % | 4.5 % | 7.8 % | 5.7 % |
| 0.5 to 1 km, 17, 302, 590 | 2.3 % | 4.9 % | 8.1 % | - |
| 0.5 km, 17, 302, 590 | - | - | - | 6.0 % |
| 0.5 to 1 km, **33, 302, 1454** | out of memory | **3.1 %** | out of memory | **2.2 %** |
| 0.5 to 1 km, 33, 590, 1454 | out of memory | out of memory | out of memory | out of memory |

Finer directions and columns bring the two together, and the gate of 2 % is not reached by the finest that a CI machine with 48 GB of swap can hold. The grid is not made finer without end to pass: as section 7.1 says for this case, compression is judged by day only, and whatever form is chosen gets the status **`DAY ONLY`**.

## F: what three depths leave open

A result of its own: [F_CROSS.md](F_CROSS.md). Two stations, equal depths within the error of measurement, 55 pairs. Within 30° of the Sun at least a fifth to a third of the errors exceed 5 % for any function of the three depths; beyond 30° it is not settled.

## What was learnt

- **32 streams are too few for sasktran2** (not for PythonicDISORT, whose correction of the aureole leaves 0.003 % at 16). With coarse particles, depth 0.6 and the Sun at 15°, the aureole is off by 2.0 % at 32 and by 0.6 % at 48. Fine particles need no more than 16.
- **sasktran2 near the zenith.** It keeps the multiply scattered light in steps of 0.02 of the cosine of the view. Inside the last one, up to 11.5° from the zenith, it was 1.4 to 1.8 % off at any number of streams. `transfer.py` redraws that arc from the directions where the code is right; 0.16 % is left.
- **sasktran2 has no flat Earth for a view from below.** Ten radii stand for it, 0.05 % off. At a thousand radii the code loses its digits and returns nonsense.
- **A sign.** The coefficient b1 of air had the sign opposite to that of the particles. Clear polarised air passed; haze, where the two add up, missed its gate by a little (1.04 to 1.26 %). Mended; what sasktran2 had computed in twilight before is void.
- **A check that can pass on nothing** is no check: two scripts said "ok" for no days at all or for an empty value. They now fail.
