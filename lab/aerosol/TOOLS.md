# The tools, gate 7.1

Checked before any measured day is read. Each line can be run again with the script named.

| | gate | found | |
|---|---|---|---|
| spheres | 0.1 % | the ten cases of Wiscombe's table to the printed digits; both kinds of particles against miepython within 5e-10 | **passed**, `tools/spheres.py` |
| transport by day, without polarisation | 1 % | sasktran2 against PythonicDISORT: 0.65 % at 48 streams, 0.44 % at 64, in the worst ring | **passed**, `tools/day.py 48` |
| transport by day, polarised air | 1 % | against the tables of Natraj and Hovenier: sasktran2 0.52 %, our random walks 0.64 % with 0.5 % of noise. Without polarisation 15.5 % | **passed**, `tools/polarised.py` |
| transport by day, polarised haze, flat | 1 % | sasktran2 against the walks at 440 and 675 nm: Sun 40° 0.23 % (675 nm only), 15° 0.37 %, 5° 0.95 % | **passed**, `tools/hazy.py` |
| the same, round Earth | – | Sun 40° 1.0 %, 15° 1.5 %, 5° 3.9 % (675 nm only): sasktran2 takes the multiply scattered light from a flat sky | not a gate; part of the error of a flat sky |
| **spheroids** | 5 % in every ring | medians against AERONET's own phase functions, 15 sites, 40 days each: 3.8 % at most, but 4.1 to 7.2 % beyond 120° at Banizoumbou, Dakar and Solar_Village | **not passed**, `tools/describe.py` |

## Why the spheroids do not agree

Where the particles are spheres the same code gives AERONET's phase functions within 2.4 %. Where nine tenths are spheroids and most of them large, ours are about 2 % too dark at 30 to 60° and 5 to 7 % too bright from 110 to 170°, at all four bands alike (Banizoumbou). Checked, and not the reason:

- the whole of the shapes was found in the archive, for every index; the phase functions have a mean of 1 within 0.5 % up to size parameter 130, 1.8 % at 260;
- sizes are taken as those of the sphere of equal volume; the extinction agrees within 2 %, while the other reading would shift it by about 5 %;
- the shares of the shapes in MOPSMAP are those of the original (as in NASA's [GEOSmie](https://github.com/GEOS-ESM/GEOSmie)), put on its grid: 0.076, 0.121, 0.123, 0.124, 0.121, 0.115, 0.109, 0.102, 0.109 against 0.080, 0.119, 0.122, 0.123, 0.121, 0.115, 0.108, 0.102, 0.109.

What is left, by exclusion and not proved, is the kernels themselves: MOPSMAP's and Dubovik's were computed apart, for large particles by different versions of geometric optics. AERONET's own are given out by GRASP after signing in; they were not fetched.

## What was learnt

- **32 streams are too few for sasktran2** (not for PythonicDISORT, whose correction of the aureole leaves 0.003 % at 16). With coarse particles, depth 0.6 and the Sun at 15°, the aureole is off by 2.0 % at 32 and by 0.6 % at 48. Fine particles need no more than 16.
- **sasktran2 near the zenith.** It keeps the multiply scattered light in steps of 0.02 of the cosine of the view. Inside the last one, up to 11.5° from the zenith, it was 1.4 to 1.8 % off at any number of streams. `transfer.py` redraws that arc from the directions where the code is right; 0.16 % is left.
- **sasktran2 has no flat Earth for a view from below.** Ten radii stand for it, 0.05 % off. At a thousand radii the code loses its digits and returns nonsense.
- **A sign.** The coefficient b1 of air had the sign opposite to that of the particles. Clear polarised air passed; haze, where the two add up, missed its gate by a little (1.04 to 1.26 %). Mended; what sasktran2 had computed in twilight before is void.
- **A check that can pass on nothing** is no check: two scripts said "ok" for no days at all or for an empty value. They now fail.
