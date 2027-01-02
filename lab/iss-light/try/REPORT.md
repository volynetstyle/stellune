# The brightness of the station on ALPACA’s pictures: what came out

**A try of the program on a few training passes that are parted at will. No number here answers anything.**

Made by [report.mts](../report.mts) in run [53220928874](https://github.com/volynetstyle/stellune/actions/runs/53220928874) at 45664a9e, by the rules of [PROTOCOL.md](../PROTOCOL.md). Nothing in it was written by hand.

## What was measured

1383 passes went over 20° at Paranal with the Sun under −6°, from 2023-01-01 to 2027-01-01. 10 of them are in this run, on 21 pictures of ALPACA and 12 of MASCOT. 16 and 10 came through the gates; 7 passes give 58 samples of 10 s in the whole Sun.

| Gate | Pictures of ALPACA left out |
|---|---|
| Q5: too few good seconds | 2 |
| Q2: full pixels | 1 |
| Q3: stars | 2 |

| Detector of ALPACA | Pictures | Passes | Full | In the law |
|---|---|---|---|---|
| 8750 × 8750 | 12 | 7 | 0 | yes |
| 4096 × 4096 | 5 | 2 | 1 | **no**: more than 2 % of them are full, and a law without its brightest would be too faint |

All of them with their reasons: [excluded.csv](excluded.csv).

## The end: **Not enough**

C1 fails.

- The law that was chosen on training nights and confirmed on the others: **distance alone**. V₁₀₀₀ = −0.57, and V = V₁₀₀₀ + 5 log₁₀(d / 1000 km).
- On passes that took no part it is off by 0.57 mag r.m.s.; the bias is +0.39 mag. Its 68 % interval (± 0.878 mag) held 100 % of them, that of 95 % held 100 %.
- The same law from both samples together: V₁₀₀₀ = −0.41. It was tested nowhere.

## Recommendation

None: this is a try.

## The criteria

|  | Criterion | Found |  |
|---|---|---|---|
| C1 | 25 passes and 8 windows in each sample | 4 in 4 and 3 in 3 | **fails** |
| C2 | bias within ± 0.20 mag | +0.39 (−0.14 … +0.77) | **fails** |
| C3 | 68 % hold 58–78 %, 95 % hold 90 % or more | 100 % (100 % … 100 %) and 100 % | **fails** |
| C4 | 68 % interval ± 0.7 mag at most | ± 0.87 | **fails** |
| C5 | MASCOT less ALPACA within ± 0.20 mag, 5 passes | −0.18 (−0.26 … −0.09) on 7 | holds |
| C6 | the law beats distance alone | it does not | **fails** |
| C7 | a range of phase with 8 passes and a bias within ± 0.35 mag | none | **fails** |

## Two samples

- Training: 4 passes in 4 nights and 4 windows, 37 samples.
- Validation: 3 passes in 3 nights and 3 windows, 21 samples.
- Leak: the residuals of 0 pairs of passes one night apart go together by – (p = –). No leak is found, and the verdict is taken from the split by nights.

## The laws

CRPS is the mean error of a told distribution, mag; less is better. In training, windows were left out in turns.

| Law | Free | Training CRPS | Validation CRPS | r.m.s. | Bias (95 %) | in 68 % | in 95 % |
|---|---|---|---|---|---|---|---|
| **D distance alone** | 1 | 0.488 | 0.343 | 0.57 | +0.39 (−0.14 … +0.77) | 100 % | 100 % |
| P line in phase | 2 | 0.529 | 0.341 | 0.53 | +0.42 (−0.02 … +0.68) | 100 % | 100 % |
| P2 parabola in phase | 3 | 0.600 | 0.365 | 0.54 | +0.31 (−0.27 … +0.74) | 100 % | 100 % |
| L05 line of 2005, as published | 0 | 0.583 | 0.629 | 1.05 | +0.99 (+0.53 … +1.23) | 36 % | 100 % |
| S05 white ball with the level of 2005 | 0 | 0.544 | 0.419 | 0.70 | +0.52 (+0.07 … +1.11) | 88 % | 100 % |
| E6 the estimate on the card | 0 | 0.394 | 0.264 | 0.40 | +0.26 (−0.13 … +0.58) | 100 % | 100 % |
| G1 phase, Sun over the orbit’s plane | 3 | 0.631 | 0.351 | 0.52 | +0.29 (−0.12 … +0.87) | 100 % | 100 % |
| G2 phase, observer from straight down | 3 | 0.558 | 0.368 | 0.59 | +0.52 (+0.31 … +0.63) | 88 % | 100 % |
| G3 phase, observer from the flight | 3 | 1.817 | 0.804 | 0.52 | +0.41 (−0.03 … +0.67) | 100 % | 100 % |
| G4 phase, height in the sky | 3 | 0.603 | 0.408 | 0.67 | +0.60 (+0.48 … +0.69) | 88 % | 100 % |
| G5 phase, free power of the distance | 3 | 0.615 | 0.429 | 0.71 | +0.64 (+0.54 … +0.74) | 88 % | 100 % |
| G6 phase, year | 3 | 0.598 | 0.374 | 0.59 | +0.50 (+0.21 … +0.92) | 100 % | 100 % |
| B ball, wings and box | 5 | 0.474 | 0.360 | 0.59 | +0.57 (+0.42 … +0.69) | 100 % | 100 % |

| From | To | CRPS in training | Gain on validation | Difference, 95 % |  |
|---|---|---|---|---|---|
| D | P | +0.0415 | 0.6 % | −0.0860 … +0.0669 | not taken |
| D | P2 | +0.1120 | −6.2 % | −0.0072 … +0.0742 | not taken |
| D | B | −0.0133 | −4.9 % | −0.0494 … +0.0711 | not taken |
| one width | the residuals | −0.0162 | 11.8 % | −0.0934 … +0.0481 | not taken |
| one width | width by phase | +0.0009 | 2.0 % | −0.0116 … −0.0009 | not taken |

![The laws](laws.svg)

![Passes by phase](phase.svg)

### By the other split (whole windows)

3 passes in 3 nights and 3 windows, 16 samples against 4 passes in 4 nights and 4 windows, 42 samples. Chosen: distance alone. Bias +0.16, in 68 % 95 %, in 95 % 100 %, CRPS 0.349.

| Law | Free | Training CRPS | Validation CRPS | r.m.s. | Bias (95 %) | in 68 % | in 95 % |
|---|---|---|---|---|---|---|---|
| **D distance alone** | 1 | 0.514 | 0.349 | 0.57 | +0.16 (−0.25 … +0.58) | 95 % | 100 % |
| P line in phase | 2 | 1.064 | 1.030 | 1.86 | −0.26 (−1.36 … +1.00) | 74 % | 94 % |
| P2 parabola in phase | 3 | 0.649 | 0.772 | 1.58 | +0.75 (+0.42 … +1.07) | 74 % | 93 % |
| L05 line of 2005, as published | 0 | 0.654 | 0.557 | 0.95 | +0.84 (+0.46 … +1.23) | 57 % | 100 % |
| S05 white ball with the level of 2005 | 0 | 0.607 | 0.423 | 0.68 | +0.30 (−0.04 … +0.85) | 89 % | 100 % |
| E6 the estimate on the card | 0 | 0.447 | 0.278 | 0.40 | +0.11 (−0.24 … +0.46) | 100 % | 100 % |
| G1 phase, Sun over the orbit’s plane | 3 | 1.509 | 1.089 | 1.89 | −0.24 (−1.32 … +1.05) | 88 % | 97 % |
| G2 phase, observer from straight down | 3 | 1.241 | 1.200 | 2.13 | −0.98 (−1.68 … +0.15) | 71 % | 95 % |
| G3 phase, observer from the flight | 3 | 1.520 | 4.170 | 8.37 | +3.80 (−0.97 … +10.63) | 65 % | 80 % |
| G4 phase, height in the sky | 3 | 1.224 | 1.229 | 2.12 | −1.30 (−2.30 … −0.57) | 56 % | 100 % |
| G5 phase, free power of the distance | 3 | 0.756 | 0.951 | 1.62 | −0.74 (−1.48 … +0.11) | 53 % | 86 % |
| G6 phase, year | 3 | 0.644 | 2.502 | 3.44 | −1.06 (−3.46 … +2.06) | 15 % | 31 % |
| B ball, wings and box | 5 | 0.584 | 0.357 | 0.52 | +0.24 (−0.17 … +0.64) | 100 % | 100 % |

## Where it holds

On validation passes, by the chosen law. The range that can be promised: none.

|  | Passes | Bias (95 %) | r.m.s. | in 68 % | in 95 % |
|---|---|---|---|---|---|
| phase 60°–90° | 2 | +0.05 (−0.25 … +0.34) | 0.30 | 100 % | 100 % |
| phase 90°–120° | 3 | +0.40 (−0.12 … +0.68) | 0.56 | 100 % | 100 % |
| phase 120°–150° | 1 | +0.81 (+0.81 … +0.81) | 0.81 | 100 % | 100 % |

|  | Passes | Bias (95 %) | r.m.s. | in 68 % | in 95 % |
|---|---|---|---|---|---|
| 0–600 km | 1 | +0.32 (+0.32 … +0.32) | 0.33 | 100 % | 100 % |
| 600–900 km | 3 | +0.44 (−0.20 … +0.75) | 0.63 | 100 % | 100 % |
| 900–3000 km | 3 | +0.54 (−0.04 … +0.83) | 0.67 | 100 % | 100 % |
| 20°–35° high | 3 | +0.47 (−0.14 … +0.78) | 0.64 | 100 % | 100 % |
| 35°–60° high | 1 | +0.29 (+0.29 … +0.29) | 0.30 | 100 % | 100 % |
| 60°–90° high | 1 | +0.34 (+0.34 … +0.34) | 0.34 | 100 % | 100 % |
| no Moon | 3 | +0.39 (−0.14 … +0.77) | 0.57 | 100 % | 100 % |
| 2023 | 1 | +0.77 (+0.77 … +0.77) | 0.78 | 100 % | 100 % |
| 2024 | 1 | −0.14 (−0.14 … −0.14) | 0.17 | 100 % | 100 % |
| 2026 | 1 | +0.53 (+0.53 … +0.53) | 0.58 | 100 % | 100 % |

![Residuals](residuals.svg)

## Three kinds of error

|  | mag | How |
|---|---|---|
| **Instrument**: stars of a picture about its zero point | 0.061 | median of the held-out r.m.s., one star |
| stars near the trail | 0.007 | median size of their mean, 15 pictures |
| MASCOT less ALPACA | −0.18 ± 0.12 | 7 passes; the scatter is that of passes. Not taken out anywhere |
| colour of the station ± 0.3 in B − V | 0.016 | the colour is not known |
| one second | 0.012 | noise along the trail |
| **Extraction**: sums half as wide again | 0.018 | median over pictures |
| from a picture to the next | 0.182 | 7 pairs in one pass, slope of the law taken out; for one picture, calibration in it |
| **The station**: between passes | 0.36 | over the line in phase, less the step above |
| within a pass | 0.50 | samples of 10 s about the line with the pass’s own shift |

The clock of the camera: 16 pictures tell it, +0.51 s in the median, from −2.76 to +2.50 s. Geometry is taken by the place on the trail, so it moves no magnitude. The air and the lens together take 0.62 mag at 30° and 0.15 at 60° more than at the zenith; the stars of a picture cannot part the two. Where MASCOT's shutter was open longer than it says, its stars got more light and the station comes out too faint by the same: 0.02 mag in the median of 3 passes that show both ends. That is told beside the difference (cameras.csv) and not taken out of it.

![The two cameras](cameras.svg)

## The edge of the shadow

Fall from the level between 6 and 10 radii, slope of the line in phase taken out, mag, against the height of the Sun's centre over the limb of the solid Earth, in radii of the Sun. 2 validation passes follow the curve of the training to 0.05 mag r.m.s. from 1 to 6: by the protocol (8 passes, 0.3 mag) it **does not hold**.

| Height | Training | Median | 68 % | Validation | Median | Without air |
|---|---|---|---|---|---|---|
| 6.0 | 4 | −0.04 | −0.07 … 0.01 | 2 | −0.02 | 0.00 |
| 5.5 | 4 | −0.06 | −0.11 … 0.02 | 2 | −0.07 | 0.00 |
| 5.0 | 4 | −0.05 | −0.09 … 0.04 | 2 | −0.07 | 0.00 |
| 4.5 | 4 | −0.07 | −0.11 … 0.05 | 2 | −0.11 | 0.00 |
| 4.0 | 4 | −0.02 | −0.06 … 0.09 | 1 | −0.11 | 0.00 |
| 3.5 | 4 | 0.08 | 0.03 … 0.18 | 2 | 0.06 | 0.00 |
| 3.0 | 3 | – | 0.28 … 0.47 | 2 | 0.28 | 0.00 |
| 2.5 | 3 | – | 0.72 … 0.90 | 2 | 0.64 | 0.00 |
| 2.0 | 3 | – | 1.42 … 1.55 | 2 | 1.29 | 0.00 |
| 1.5 | 3 | – | 2.07 … 2.18 | 2 | 1.90 | 0.00 |
| 1.0 | 3 | – | 2.46 … 2.71 | 2 | 2.45 | 0.00 |
| 0.5 | 2 | – | 3.17 … 3.20 | 2 | 2.93 | 0.24 |
| 0.0 | 3 | – | 2.85 … 3.55 | 1 | 3.72 | 0.75 |
| −0.5 | 1 | – | 3.72 … 3.72 | 1 | 4.31 | 1.77 |
| −1.0 | 1 | – | 4.24 … 4.24 | 0 | – | dark |

![The shadow](shadow.svg)

## Flashes

1 in 13 minutes in the whole Sun: 0.077 a minute (95 %: 0.000 … 0.276), on 1 passes of 9. Median size 0.60 mag, the largest 0.60; 3 s long in the median. A glint that lasts 10 s or more is not counted here, but it is in the samples of the law. Seconds fainter by as much, which nothing should make: 6; that is how many of them may be faults. What is shorter than half a second does not show in a median of a second.

| UTC | Phase | Brighter by | V | Seconds |
|---|---|---|---|---|
| 2025-01-17 08:26:17 | 137° | 0.60 | −3.22 | 3 |

## Is the sample enough

| Training passes | CRPS on validation | 68 % of draws |
|---|---|---|
| 4 | 0.336 | 0.336 … 0.336 |

Passes scatter by 0.40 mag. The level to 0.1 mag (one sigma) takes 42 passes, a coverage of 68 % known to ± 5 % takes 88 on validation. More passes make the law surer, not a pass: 0.40 mag stay.

![Learning](learning.svg)

## The same with other choices

They decide nothing; they show on what the answer hangs.

|  | Passes | Chosen | Bias | in 68 % | in 95 % | CRPS |
|---|---|---|---|---|---|---|
| all, as above | 7 | D | +0.39 | 100 % | 100 % | 0.343 |
| stars to 0.10 mag, as in the trial | 7 | D | +0.39 | 100 % | 100 % | 0.346 |
| without the Moon | 5 | P | +0.16 | 100 % | 100 % | 0.242 |
| 30° high or more | 6 | D | +0.30 | 100 % | 100 % | 0.299 |
| from 2024 on | 6 | D | +0.19 | 100 % | 100 % | 0.284 |
| every detector, full pixels as they came | 9 | D | +0.18 | 67 % | 100 % | 0.338 |

## The hypotheses

|  | Said | Found |
|---|---|---|
| H1 | phase tells something | not shown |
| H2 | the line of 2005 is too bright | yes, by 0.99 mag |
| H3 | what is left is a shift of a whole pass | not shown: 0.40 between, 0.50 within, 0.18 by the measurement |
| H4 | how it stands takes a part of it away | not shown: the best, ball, wings and box, gave −4.9 % |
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
