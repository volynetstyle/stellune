# The brightness of the station on ALPACA’s pictures: what came out

**A try of the program on a few training passes that are parted at will. No number here answers anything.**

Made by [report.mts](../report.mts) in run [53218176480](https://github.com/volynetstyle/stellune/actions/runs/53218176480) at 16e63ef3, by the rules of [PROTOCOL.md](../PROTOCOL.md). Nothing in it was written by hand.

## What was measured

1383 passes went over 20° at Paranal with the Sun under −6°, from 2023-01-01 to 2027-01-01. 10 of them are in this run, on 21 pictures of ALPACA and 12 of MASCOT. 13 and 10 came through the gates; 8 passes give 70 samples of 10 s in the whole Sun.

| Gate | Pictures of ALPACA left out |
|---|---|
| Q5: too few good seconds | 2 |
| Q3: stars | 5 |
| Q4: sums | 1 |

All of them with their reasons: [excluded.csv](excluded.csv).

## The end: **Not enough**

C1 fails.

- The law that was chosen on training nights and confirmed on the others: **distance alone**. V₁₀₀₀ = −0.55, and V = V₁₀₀₀ + 5 log₁₀(d / 1000 km).
- On passes that took no part it is off by 0.55 mag r.m.s.; the bias is +0.36 mag. Its 68 % interval (± 0.771 mag) held 66 % of them, that of 95 % held 100 %.
- The same law from both samples together: V₁₀₀₀ = −0.41. It was tested nowhere.

## Recommendation

None: this is a try.

## The criteria

|  | Criterion | Found |  |
|---|---|---|---|
| C1 | 25 passes and 8 windows in each sample | 5 in 5 and 3 in 3 | **fails** |
| C2 | bias within ± 0.20 mag | +0.36 (−0.17 … +0.75) | **fails** |
| C3 | 68 % hold 58–78 %, 95 % hold 90 % or more | 66 % (25 % … 100 %) and 100 % | holds |
| C4 | 68 % interval ± 0.7 mag at most | ± 0.77 | **fails** |
| C5 | MASCOT less ALPACA within ± 0.20 mag, 5 passes | −0.22 (−0.28 … −0.17) on 6 | **fails** |
| C6 | the law beats distance alone | it does not | **fails** |
| C7 | a range of phase with 8 passes and a bias within ± 0.35 mag | none | **fails** |

## Two samples

- Training: 5 passes in 5 nights and 5 windows, 49 samples.
- Validation: 3 passes in 3 nights and 3 windows, 21 samples.
- Leak: the residuals of 0 pairs of passes one night apart go together by – (p = –). No leak is found, and the verdict is taken from the split by nights.

## The laws

CRPS is the mean error of a told distribution, mag; less is better. In training, windows were left out in turns.

| Law | Free | Training CRPS | Validation CRPS | r.m.s. | Bias (95 %) | in 68 % | in 95 % |
|---|---|---|---|---|---|---|---|
| **D distance alone** | 1 | 0.420 | 0.326 | 0.55 | +0.36 (−0.17 … +0.75) | 66 % | 100 % |
| P line in phase | 2 | 0.426 | 0.323 | 0.53 | +0.43 (−0.01 … +0.70) | 88 % | 100 % |
| P2 parabola in phase | 3 | 0.472 | 0.325 | 0.51 | +0.34 (−0.18 … +0.66) | 100 % | 100 % |
| L05 line of 2005, as published | 0 | 0.546 | 0.635 | 1.05 | +0.99 (+0.53 … +1.23) | 36 % | 100 % |
| S05 white ball with the level of 2005 | 0 | 0.499 | 0.411 | 0.70 | +0.52 (+0.07 … +1.11) | 70 % | 100 % |
| E6 the estimate on the card | 0 | 0.351 | 0.253 | 0.40 | +0.26 (−0.13 … +0.58) | 100 % | 100 % |
| G1 phase, Sun over the orbit’s plane | 3 | 0.462 | 0.319 | 0.53 | +0.35 (−0.07 … +0.87) | 75 % | 100 % |
| G2 phase, observer from straight down | 3 | 0.454 | 0.345 | 0.58 | +0.51 (+0.24 … +0.68) | 85 % | 100 % |
| G3 phase, observer from the flight | 3 | 0.789 | 0.435 | 0.55 | +0.45 (+0.01 … +0.71) | 100 % | 100 % |
| G4 phase, height in the sky | 3 | 0.476 | 0.377 | 0.64 | +0.58 (+0.37 … +0.74) | 85 % | 100 % |
| G5 phase, free power of the distance | 3 | 0.493 | 0.399 | 0.68 | +0.62 (+0.44 … +0.78) | 85 % | 100 % |
| G6 phase, year | 3 | 0.443 | 0.315 | 0.51 | +0.43 (+0.05 … +0.68) | 100 % | 100 % |
| B ball, wings and box | 5 | 0.414 | 0.361 | 0.61 | +0.58 (+0.41 … +0.71) | 91 % | 100 % |

| From | To | CRPS in training | Gain on validation | Difference, 95 % |  |
|---|---|---|---|---|---|
| D | P | +0.0063 | 1.0 % | −0.0930 … +0.0897 | not taken |
| D | P2 | +0.0518 | 0.6 % | −0.0526 … +0.0292 | not taken |
| D | B | −0.0055 | −10.5 % | −0.0262 … +0.0730 | not taken |
| one width | the residuals | −0.0153 | 11.6 % | −0.0812 … +0.0421 | not taken |
| one width | width by phase | +0.0015 | 1.4 % | −0.0075 … −0.0017 | not taken |

![The laws](laws.svg)

![Passes by phase](phase.svg)

### By the other split (whole windows)

4 passes in 4 nights and 4 windows, 28 samples against 4 passes in 4 nights and 4 windows, 42 samples. Chosen: distance alone. Bias +0.14, in 68 % 92 %, in 95 % 100 %, CRPS 0.331.

| Law | Free | Training CRPS | Validation CRPS | r.m.s. | Bias (95 %) | in 68 % | in 95 % |
|---|---|---|---|---|---|---|---|
| **D distance alone** | 1 | 0.409 | 0.331 | 0.56 | +0.14 (−0.28 … +0.56) | 92 % | 100 % |
| P line in phase | 2 | 0.627 | 0.437 | 0.73 | +0.04 (−0.51 … +0.57) | 92 % | 100 % |
| P2 parabola in phase | 3 | 0.588 | 0.767 | 1.68 | +0.83 (+0.50 … +1.16) | 79 % | 91 % |
| L05 line of 2005, as published | 0 | 0.594 | 0.557 | 0.95 | +0.84 (+0.46 … +1.23) | 52 % | 100 % |
| S05 white ball with the level of 2005 | 0 | 0.538 | 0.408 | 0.68 | +0.30 (−0.04 … +0.85) | 86 % | 100 % |
| E6 the estimate on the card | 0 | 0.382 | 0.261 | 0.40 | +0.11 (−0.24 … +0.46) | 100 % | 100 % |
| G1 phase, Sun over the orbit’s plane | 3 | 0.629 | 0.463 | 0.79 | +0.19 (−0.38 … +0.85) | 69 % | 100 % |
| G2 phase, observer from straight down | 3 | 0.725 | 0.482 | 0.79 | −0.06 (−0.54 … +0.48) | 92 % | 100 % |
| G3 phase, observer from the flight | 3 | 4.749 | 2.310 | 2.16 | −0.41 (−1.86 … +1.16) | 100 % | 100 % |
| G4 phase, height in the sky | 3 | 0.922 | 0.520 | 0.77 | −0.07 (−0.57 … +0.43) | 100 % | 100 % |
| G5 phase, free power of the distance | 3 | 0.796 | 0.487 | 0.77 | −0.11 (−0.64 … +0.42) | 98 % | 100 % |
| G6 phase, year | 3 | 1.119 | 0.582 | 0.77 | −0.08 (−0.58 … +0.58) | 100 % | 100 % |
| B ball, wings and box | 5 | 0.449 | 0.329 | 0.53 | +0.25 (−0.16 … +0.66) | 100 % | 100 % |

## Where it holds

On validation passes, by the chosen law. The range that can be promised: none.

|  | Passes | Bias (95 %) | r.m.s. | in 68 % | in 95 % |
|---|---|---|---|---|---|
| phase 60°–90° | 2 | +0.02 (−0.27 … +0.31) | 0.30 | 100 % | 100 % |
| phase 90°–120° | 3 | +0.37 (−0.15 … +0.65) | 0.54 | 86 % | 100 % |
| phase 120°–150° | 1 | +0.78 (+0.78 … +0.78) | 0.78 | 0 % | 100 % |

|  | Passes | Bias (95 %) | r.m.s. | in 68 % | in 95 % |
|---|---|---|---|---|---|
| 0–600 km | 1 | +0.30 (+0.30 … +0.30) | 0.31 | 100 % | 100 % |
| 600–900 km | 3 | +0.41 (−0.22 … +0.73) | 0.61 | 67 % | 100 % |
| 900–3000 km | 3 | +0.51 (−0.06 … +0.80) | 0.65 | 33 % | 100 % |
| 20°–35° high | 3 | +0.44 (−0.17 … +0.76) | 0.62 | 55 % | 100 % |
| 35°–60° high | 1 | +0.27 (+0.27 … +0.27) | 0.28 | 100 % | 100 % |
| 60°–90° high | 1 | +0.31 (+0.31 … +0.31) | 0.32 | 100 % | 100 % |
| no Moon | 3 | +0.36 (−0.17 … +0.75) | 0.55 | 66 % | 100 % |
| 2023 | 1 | +0.75 (+0.75 … +0.75) | 0.75 | 25 % | 100 % |
| 2024 | 1 | −0.17 (−0.17 … −0.17) | 0.19 | 100 % | 100 % |
| 2026 | 1 | +0.51 (+0.51 … +0.51) | 0.56 | 73 % | 100 % |

![Residuals](residuals.svg)

## Three kinds of error

|  | mag | How |
|---|---|---|
| **Instrument**: stars of a picture about its zero point | 0.060 | median of the held-out r.m.s., one star |
| stars near the trail | 0.009 | median size of their mean, 12 pictures |
| MASCOT less ALPACA | −0.22 ± 0.08 | 6 passes; the scatter is that of passes. Not taken out anywhere |
| colour of the station ± 0.3 in B − V | 0.013 | the colour is not known |
| one second | 0.012 | noise along the trail |
| **Extraction**: sums half as wide again | 0.018 | median over pictures |
| from a picture to the next | 0.229 | 5 pairs in one pass, slope of the law taken out; for one picture, calibration in it |
| **The station**: between passes | 0.31 | over the line in phase, less the step above |
| within a pass | 0.46 | samples of 10 s about the line with the pass’s own shift |

The clock of the camera: 13 pictures tell it, +0.42 s in the median, from −2.76 to +2.50 s. Geometry is taken by the place on the trail, so it moves no magnitude. The air and the lens together take 0.62 mag at 30° and 0.15 at 60° more than at the zenith; the stars of a picture cannot part the two.

![The two cameras](cameras.svg)

## The edge of the shadow

Fall from the level in the whole Sun, mag, against the height of the Sun's centre over the limb of the solid Earth, in radii of the Sun. 0 validation passes follow the curve of the training to – mag r.m.s. from 1 to 6: by the protocol (8 passes, 0.3 mag) it **does not hold**.

| Height | Training | Median | 68 % | Validation | Median | Without air |
|---|---|---|---|---|---|---|
| 6.0 | 3 | – | −0.30 … 0.00 | 2 | −0.14 | 0.00 |
| 5.5 | 3 | – | −0.33 … −0.01 | 2 | −0.21 | 0.00 |
| 5.0 | 3 | – | −0.33 … 0.02 | 2 | −0.22 | 0.00 |
| 4.5 | 3 | – | −0.36 … −0.02 | 2 | −0.27 | 0.00 |
| 4.0 | 3 | – | −0.35 … 0.02 | 1 | −0.30 | 0.00 |
| 3.5 | 3 | – | −0.28 … 0.08 | 2 | −0.12 | 0.00 |
| 3.0 | 2 | – | 0.20 … 0.33 | 2 | 0.08 | 0.00 |
| 2.5 | 2 | – | 0.63 … 0.76 | 2 | 0.44 | 0.00 |
| 2.0 | 2 | – | 1.35 … 1.47 | 2 | 1.07 | 0.00 |
| 1.5 | 2 | – | 1.91 … 1.96 | 2 | 1.67 | 0.00 |
| 1.0 | 2 | – | 2.31 … 2.40 | 2 | 2.22 | 0.00 |
| 0.5 | 1 | – | 2.95 … 2.95 | 2 | 2.69 | 0.24 |
| 0.0 | 2 | – | 2.66 … 3.29 | 1 | 3.47 | 0.75 |
| −0.5 | 0 | – | – … – | 1 | 4.06 | 1.77 |
| −1.0 | 0 | – | – … – | 0 | – | dark |

![The shadow](shadow.svg)

## Flashes

1 in 11 minutes in the whole Sun: 0.091 a minute (95 %: 0.000 … 0.330), on 1 passes of 8. Median size 0.60 mag, the largest 0.60; 3 s long in the median. Seconds fainter by as much, which nothing should make: 6; that is how many of them may be faults. What is shorter than half a second does not show in a median of a second.

| UTC | Phase | Brighter by | V | Seconds |
|---|---|---|---|---|
| 2025-01-17 08:26:17 | 137° | 0.60 | −3.22 | 3 |

## Is the sample enough

| Training passes | CRPS on validation | 68 % of draws |
|---|---|---|
| 5 | 0.323 | 0.323 … 0.323 |

Passes scatter by 0.39 mag. The level to 0.1 mag (one sigma) takes 36 passes, a coverage of 68 % known to ± 5 % takes 88 on validation. More passes make the law surer, not a pass: 0.39 mag stay.

![Learning](learning.svg)

## The same with other choices

They decide nothing; they show on what the answer hangs.

|  | Passes | Chosen | Bias | in 68 % | in 95 % | CRPS |
|---|---|---|---|---|---|---|
| all, as above | 8 | D | +0.36 | 66 % | 100 % | 0.326 |
| stars to 0.10 mag, as in the trial | 7 | D | +0.39 | 100 % | 100 % | 0.346 |
| without the Moon | 6 | D | +0.24 | 100 % | 100 % | 0.297 |
| 30° high or more | 7 | D | +0.29 | 62 % | 100 % | 0.286 |
| from 2024 on | 6 | D | +0.19 | 100 % | 100 % | 0.284 |

## The hypotheses

|  | Said | Found |
|---|---|---|
| H1 | phase tells something | not shown |
| H2 | the line of 2005 is too bright | yes, by 0.99 mag |
| H3 | what is left is a shift of a whole pass | not shown: 0.39 between, 0.46 within, 0.23 by the measurement |
| H4 | how it stands takes a part of it away | not shown: the best, ball, wings and box, gave −10.5 % |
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
