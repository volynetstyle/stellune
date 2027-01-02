# The brightness of the station on ALPACA’s pictures: what came out

**A try of the program on a few training passes that are parted at will. No number here answers anything.**

Made by [report.mts](../report.mts) in run [53219546006](https://github.com/volynetstyle/stellune/actions/runs/53219546006) at 0c449179, by the rules of [PROTOCOL.md](../PROTOCOL.md). Nothing in it was written by hand.

## What was measured

1383 passes went over 20° at Paranal with the Sun under −6°, from 2023-01-01 to 2027-01-01. 10 of them are in this run, on 21 pictures of ALPACA and 12 of MASCOT. 16 and 10 came through the gates; 9 passes give 82 samples of 10 s in the whole Sun.

| Gate | Pictures of ALPACA left out |
|---|---|
| Q5: too few good seconds | 2 |
| Q2: full pixels | 1 |
| Q3: stars | 2 |

All of them with their reasons: [excluded.csv](excluded.csv).

## The end: **Not enough**

C1 fails.

- The law that was chosen on training nights and confirmed on the others: **distance alone**. V₁₀₀₀ = −0.56, and V = V₁₀₀₀ + 5 log₁₀(d / 1000 km).
- On passes that took no part it is off by 0.49 mag r.m.s.; the bias is +0.27 mag. Its 68 % interval (± 0.774 mag) held 74 % of them, that of 95 % held 100 %.
- The same law from both samples together: V₁₀₀₀ = −0.44. It was tested nowhere.

## Recommendation

None: this is a try.

## The criteria

|  | Criterion | Found |  |
|---|---|---|---|
| C1 | 25 passes and 8 windows in each sample | 5 in 5 and 4 in 4 | **fails** |
| C2 | bias within ± 0.20 mag | +0.27 (−0.10 … +0.64) | **fails** |
| C3 | 68 % hold 58–78 %, 95 % hold 90 % or more | 74 % (44 % … 100 %) and 100 % | holds |
| C4 | 68 % interval ± 0.7 mag at most | ± 0.77 | **fails** |
| C5 | MASCOT less ALPACA within ± 0.20 mag, 5 passes | −0.19 (−0.26 … −0.09) on 7 | holds |
| C6 | the law beats distance alone | it does not | **fails** |
| C7 | a range of phase with 8 passes and a bias within ± 0.35 mag | none | **fails** |

## Two samples

- Training: 5 passes in 5 nights and 5 windows, 52 samples.
- Validation: 4 passes in 4 nights and 4 windows, 30 samples.
- Leak: the residuals of 0 pairs of passes one night apart go together by – (p = –). No leak is found, and the verdict is taken from the split by nights.

## The laws

CRPS is the mean error of a told distribution, mag; less is better. In training, windows were left out in turns.

| Law | Free | Training CRPS | Validation CRPS | r.m.s. | Bias (95 %) | in 68 % | in 95 % |
|---|---|---|---|---|---|---|---|
| **D distance alone** | 1 | 0.423 | 0.297 | 0.49 | +0.27 (−0.10 … +0.64) | 74 % | 100 % |
| P line in phase | 2 | 0.407 | 0.291 | 0.47 | +0.29 (−0.07 … +0.65) | 91 % | 100 % |
| P2 parabola in phase | 3 | 0.463 | 0.300 | 0.46 | +0.23 (−0.14 … +0.61) | 100 % | 100 % |
| L05 line of 2005, as published | 0 | 0.544 | 0.557 | 0.94 | +0.87 (+0.51 … +1.23) | 52 % | 100 % |
| S05 white ball with the level of 2005 | 0 | 0.501 | 0.392 | 0.66 | +0.28 (−0.25 … +0.85) | 77 % | 100 % |
| E6 the estimate on the card | 0 | 0.350 | 0.251 | 0.39 | +0.10 (−0.25 … +0.46) | 100 % | 100 % |
| G1 phase, Sun over the orbit’s plane | 3 | 0.435 | 0.286 | 0.46 | +0.23 (−0.11 … +0.63) | 75 % | 100 % |
| G2 phase, observer from straight down | 3 | 0.443 | 0.312 | 0.51 | +0.34 (+0.03 … +0.64) | 89 % | 100 % |
| G3 phase, observer from the flight | 3 | 0.769 | 0.415 | 0.51 | +0.30 (−0.09 … +0.68) | 100 % | 100 % |
| G4 phase, height in the sky | 3 | 0.462 | 0.332 | 0.55 | +0.37 (+0.02 … +0.67) | 89 % | 100 % |
| G5 phase, free power of the distance | 3 | 0.476 | 0.346 | 0.58 | +0.39 (+0.02 … +0.69) | 89 % | 100 % |
| G6 phase, year | 3 | 0.423 | 0.283 | 0.44 | +0.32 (+0.03 … +0.61) | 100 % | 100 % |
| B ball, wings and box | 5 | 0.415 | 0.331 | 0.55 | +0.36 (−0.07 … +0.67) | 91 % | 100 % |

| From | To | CRPS in training | Gain on validation | Difference, 95 % |  |
|---|---|---|---|---|---|
| D | P | −0.0165 | 2.1 % | −0.0798 … +0.0662 | not taken |
| D | P2 | +0.0405 | −0.9 % | −0.0486 … +0.0325 | not taken |
| D | B | −0.0076 | −11.3 % | −0.0103 … +0.0641 | not taken |
| one width | the residuals | −0.0137 | 8.9 % | −0.0778 … +0.0250 | not taken |
| one width | width by phase | +0.0014 | 1.0 % | −0.0068 … +0.0012 | not taken |

![The laws](laws.svg)

![Passes by phase](phase.svg)

### By the other split (whole windows)

5 passes in 5 nights and 5 windows, 40 samples against 4 passes in 4 nights and 4 windows, 42 samples. Chosen: distance alone. Bias +0.18, in 68 % 63 %, in 95 % 100 %, CRPS 0.332.

| Law | Free | Training CRPS | Validation CRPS | r.m.s. | Bias (95 %) | in 68 % | in 95 % |
|---|---|---|---|---|---|---|---|
| **D distance alone** | 1 | 0.363 | 0.332 | 0.57 | +0.18 (−0.24 … +0.59) | 63 % | 100 % |
| P line in phase | 2 | 0.451 | 0.329 | 0.54 | +0.20 (−0.21 … +0.60) | 95 % | 100 % |
| P2 parabola in phase | 3 | 0.441 | 0.503 | 1.00 | +0.58 (+0.33 … +0.76) | 76 % | 95 % |
| L05 line of 2005, as published | 0 | 0.542 | 0.560 | 0.95 | +0.84 (+0.46 … +1.23) | 52 % | 100 % |
| S05 white ball with the level of 2005 | 0 | 0.493 | 0.400 | 0.68 | +0.30 (−0.04 … +0.85) | 75 % | 100 % |
| E6 the estimate on the card | 0 | 0.349 | 0.253 | 0.40 | +0.11 (−0.24 … +0.46) | 100 % | 100 % |
| G1 phase, Sun over the orbit’s plane | 3 | 0.451 | 0.380 | 0.66 | +0.32 (−0.13 … +0.86) | 75 % | 100 % |
| G2 phase, observer from straight down | 3 | 0.476 | 0.339 | 0.56 | +0.13 (−0.29 … +0.55) | 93 % | 100 % |
| G3 phase, observer from the flight | 3 | 1.243 | 1.183 | 2.03 | +0.17 (−1.24 … +1.66) | 70 % | 97 % |
| G4 phase, height in the sky | 3 | 0.486 | 0.338 | 0.55 | +0.15 (−0.28 … +0.57) | 93 % | 100 % |
| G5 phase, free power of the distance | 3 | 0.496 | 0.341 | 0.56 | +0.14 (−0.30 … +0.58) | 93 % | 100 % |
| G6 phase, year | 3 | 0.513 | 0.335 | 0.52 | +0.06 (−0.34 … +0.49) | 98 % | 100 % |
| B ball, wings and box | 5 | 0.509 | 0.343 | 0.54 | +0.33 (−0.06 … +0.71) | 100 % | 100 % |

## Where it holds

On validation passes, by the chosen law. The range that can be promised: none.

|  | Passes | Bias (95 %) | r.m.s. | in 68 % | in 95 % |
|---|---|---|---|---|---|
| phase 60°–90° | 2 | +0.03 (−0.26 … +0.32) | 0.30 | 100 % | 100 % |
| phase 90°–120° | 4 | +0.24 (−0.17 … +0.64) | 0.49 | 89 % | 100 % |
| phase 120°–150° | 2 | +0.44 (+0.10 … +0.79) | 0.57 | 50 % | 100 % |

|  | Passes | Bias (95 %) | r.m.s. | in 68 % | in 95 % |
|---|---|---|---|---|---|
| 0–600 km | 2 | +0.02 (−0.28 … +0.31) | 0.30 | 100 % | 100 % |
| 600–900 km | 4 | +0.30 (−0.13 … +0.74) | 0.54 | 75 % | 100 % |
| 900–3000 km | 4 | +0.45 (+0.10 … +0.81) | 0.59 | 50 % | 100 % |
| 20°–35° high | 4 | +0.36 (−0.03 … +0.76) | 0.55 | 66 % | 100 % |
| 35°–60° high | 2 | +0.04 (−0.20 … +0.28) | 0.25 | 100 % | 100 % |
| 60°–90° high | 1 | +0.32 (+0.32 … +0.32) | 0.33 | 100 % | 100 % |
| no Moon | 4 | +0.27 (−0.10 … +0.64) | 0.49 | 74 % | 100 % |
| 2023 | 2 | +0.36 (−0.03 … +0.76) | 0.55 | 63 % | 100 % |
| 2024 | 1 | −0.16 (−0.16 … −0.16) | 0.18 | 100 % | 100 % |
| 2026 | 1 | +0.52 (+0.52 … +0.52) | 0.57 | 73 % | 100 % |

![Residuals](residuals.svg)

## Three kinds of error

|  | mag | How |
|---|---|---|
| **Instrument**: stars of a picture about its zero point | 0.061 | median of the held-out r.m.s., one star |
| stars near the trail | 0.007 | median size of their mean, 15 pictures |
| MASCOT less ALPACA | −0.19 ± 0.12 | 7 passes; the scatter is that of passes. Not taken out anywhere |
| colour of the station ± 0.3 in B − V | 0.016 | the colour is not known |
| one second | 0.012 | noise along the trail |
| **Extraction**: sums half as wide again | 0.017 | median over pictures |
| from a picture to the next | 0.196 | 7 pairs in one pass, slope of the law taken out; for one picture, calibration in it |
| **The station**: between passes | 0.33 | over the line in phase, less the step above |
| within a pass | 0.42 | samples of 10 s about the line with the pass’s own shift |

The clock of the camera: 16 pictures tell it, +0.51 s in the median, from −2.76 to +2.50 s. Geometry is taken by the place on the trail, so it moves no magnitude. The air and the lens together take 0.62 mag at 30° and 0.15 at 60° more than at the zenith; the stars of a picture cannot part the two. Where MASCOT's shutter was open longer than it says, its stars got more light and the station comes out too faint by the same: 0.02 mag in the median of 3 passes that show both ends. That is told beside the difference (cameras.csv) and not taken out of it.

![The two cameras](cameras.svg)

## The edge of the shadow

Fall from the level between 6 and 10 radii, slope of the line in phase taken out, mag, against the height of the Sun's centre over the limb of the solid Earth, in radii of the Sun. 2 validation passes follow the curve of the training to 0.05 mag r.m.s. from 1 to 6: by the protocol (8 passes, 0.3 mag) it **does not hold**.

| Height | Training | Median | 68 % | Validation | Median | Without air |
|---|---|---|---|---|---|---|
| 6.0 | 4 | −0.04 | −0.07 … 0.02 | 2 | −0.01 | 0.00 |
| 5.5 | 4 | −0.05 | −0.10 … 0.03 | 2 | −0.06 | 0.00 |
| 5.0 | 4 | −0.04 | −0.09 … 0.06 | 2 | −0.06 | 0.00 |
| 4.5 | 4 | −0.06 | −0.10 … 0.07 | 2 | −0.10 | 0.00 |
| 4.0 | 4 | −0.01 | −0.05 … 0.11 | 1 | −0.09 | 0.00 |
| 3.5 | 4 | 0.10 | 0.05 … 0.20 | 2 | 0.08 | 0.00 |
| 3.0 | 3 | – | 0.29 … 0.49 | 2 | 0.30 | 0.00 |
| 2.5 | 3 | – | 0.73 … 0.92 | 2 | 0.66 | 0.00 |
| 2.0 | 3 | – | 1.44 … 1.56 | 2 | 1.31 | 0.00 |
| 1.5 | 3 | – | 2.09 … 2.20 | 2 | 1.92 | 0.00 |
| 1.0 | 3 | – | 2.48 … 2.74 | 2 | 2.47 | 0.00 |
| 0.5 | 2 | – | 3.21 … 3.22 | 2 | 2.96 | 0.24 |
| 0.0 | 3 | – | 2.86 … 3.59 | 1 | 3.74 | 0.75 |
| −0.5 | 1 | – | 3.74 … 3.74 | 1 | 4.34 | 1.77 |
| −1.0 | 1 | – | 4.26 … 4.26 | 0 | – | dark |

![The shadow](shadow.svg)

## Flashes

1 in 13 minutes in the whole Sun: 0.077 a minute (95 %: 0.000 … 0.276), on 1 passes of 9. Median size 0.60 mag, the largest 0.60; 3 s long in the median. Seconds fainter by as much, which nothing should make: 6; that is how many of them may be faults. What is shorter than half a second does not show in a median of a second.

| UTC | Phase | Brighter by | V | Seconds |
|---|---|---|---|---|
| 2025-01-17 08:26:17 | 137° | 0.60 | −3.22 | 3 |

## Is the sample enough

| Training passes | CRPS on validation | 68 % of draws |
|---|---|---|
| 5 | 0.292 | 0.292 … 0.292 |

Passes scatter by 0.38 mag. The level to 0.1 mag (one sigma) takes 33 passes, a coverage of 68 % known to ± 5 % takes 88 on validation. More passes make the law surer, not a pass: 0.38 mag stay.

![Learning](learning.svg)

## The same with other choices

They decide nothing; they show on what the answer hangs.

|  | Passes | Chosen | Bias | in 68 % | in 95 % | CRPS |
|---|---|---|---|---|---|---|
| all, as above | 9 | D | +0.27 | 74 % | 100 % | 0.297 |
| stars to 0.10 mag, as in the trial | 9 | D | +0.27 | 74 % | 100 % | 0.299 |
| without the Moon | 7 | D | +0.16 | 100 % | 100 % | 0.280 |
| 30° high or more | 8 | D | +0.21 | 71 % | 100 % | 0.259 |
| from 2024 on | 6 | D | +0.19 | 100 % | 100 % | 0.284 |

## The hypotheses

|  | Said | Found |
|---|---|---|
| H1 | phase tells something | not shown |
| H2 | the line of 2005 is too bright | yes, by 0.87 mag |
| H3 | what is left is a shift of a whole pass | not shown: 0.38 between, 0.42 within, 0.20 by the measurement |
| H4 | how it stands takes a part of it away | not shown: the best, ball, wings and box, gave −11.3 % |
| H5 | one curve at the edge of the shadow | not shown |

## What stays uncertain

- The colour of the station is taken to be the Sun’s. ALPACA’s filter is 400 to 700 nm and no V; the stars turn one into the other.
- MASCOT has no filter and sees a star in a pixel or two. Its difference is told and not explained.
- One place on the Earth. Where passes at Paranal do not go (geometry, hours, seasons), nothing is known.
- Passes below 20°, by day and in bright twilight are not in it.
- How the station was really turned on each day, and what was docked, is not in the data; the box supposes that it keeps one side to the Earth.
- 0 pictures on which it was not seen, and seconds left out as full, take part only as counts.

## Data

Based on data obtained from the ESO Science Archive Facility, programmes 60.A-9300(B) (ALPACA) and 60.A-9300(A) (MASCOT), CC BY 4.0. Every picture has its link and SHA-256 in [pictures.csv](pictures.csv). The way of the station: NASA’s public trajectory (branch `data/orbits`). Stars: HYG (CC BY-SA 4.0) and Gaia DR4 (ESA/Gaia/DPAC). The line of 2005: R. Eberst and T. Molczan, [SeeSat-L](http://www.satobs.org/seesat/Aug-2005/0114.html).

Files: [samples.csv](samples.csv) (the catalogue, 10 s each), `seconds.csv.gz` (each second), [pictures.csv](pictures.csv), [excluded.csv](excluded.csv), [cameras.csv](cameras.csv), [shadow.csv](shadow.csv), [flashes.csv](flashes.csv), [result.json](result.json). The pictures of each trail are in the artifacts of the run for 90 days.
