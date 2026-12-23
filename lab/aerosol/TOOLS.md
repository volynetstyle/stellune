# The tools, gate 7.1

Checked before any measured day is read. Each line can be run again with the script named.

| | gate | found | |
|---|---|---|---|
| spheres | 0.1 % | the ten cases of Wiscombe's table to the printed digits; both kinds of particles against miepython within 5e-10 | **passed**, `tools/spheres.py` |
| transport by day, without polarisation | 1 % | sasktran2 against PythonicDISORT: 0.65 % at 48 streams, 0.44 % at 64, in the worst ring | **passed**, `tools/day.py 48` |

## What was learnt

- **32 streams are too few.** With coarse particles, depth 0.6 and the Sun at 15°, the aureole is off by 2.0 % at 32 and by 0.6 % at 48. Fine particles need no more than 16.
- **sasktran2 near the zenith.** It keeps the multiply scattered light in steps of 0.02 of the cosine of the view. Inside the last one, up to 11.5° from the zenith, it was 1.4 to 1.8 % off at any number of streams. `transfer.py` redraws that arc from the directions where the code is right; 0.16 % is left.
- **sasktran2 has no flat Earth for a view from below.** Ten radii stand for it, 0.05 % off. At a thousand radii the code loses its digits and returns nonsense.
