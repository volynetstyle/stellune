# The brightness of the station on ALPACA’s pictures: what came out

Made by [report.mts](../report.mts) in run [53222139976](https://github.com/volynetstyle/stellune/actions/runs/53222139976) at 0f53a6e0, by the rules of [PROTOCOL.md](../PROTOCOL.md). Nothing in it was written by hand.

## What was measured

1383 passes went over 20° at Paranal with the Sun under −6°, from 2023-01-01 to 2027-01-01. 203 of them are in this run, on 351 pictures of ALPACA and 242 of MASCOT. 252 and 82 came through the gates; 123 passes give 1267 samples of 10 s in the whole Sun.

| Gate | Pictures of ALPACA left out |
|---|---|
| Q3: stars | 38 |
| trail: the stars are good, the station is not seen | 8 |
| Q5: too few good seconds | 26 |
| Q2: full pixels | 7 |
| Q4: sums | 12 |
| sky: the stars were not found (cloud, dawn), or the program stopped | 8 |

| Detector of ALPACA | Pictures | Passes | Full | In the law |
|---|---|---|---|---|
| 4096 × 4096 | 52 | 31 | 5 | **no**: more than 2 % of them are full, and a law without its brightest would be too faint |
| 8750 × 8750 | 207 | 133 | 2 | yes |

All of them with their reasons: [excluded.csv](excluded.csv). 8 where the station should be and is not are a warning: a law made without them is too bright by as much as they were faint.

## The end: **Measured law**

C1 to C7 hold.

- The law that was chosen on training nights and confirmed on the others: **line in phase**. V₁₀₀₀ = −0.43 + 0.0177 (φ[°] − 90), and V = V₁₀₀₀ + 5 log₁₀(d / 1000 km).
- On passes that took no part it is off by 0.51 mag r.m.s.; the bias is −0.10 mag. Its 68 % interval (± 0.465 mag) held 70 % of them, that of 95 % held 95 %.
- The same law from both samples together: V₁₀₀₀ = −0.46 + 0.0169 (φ[°] − 90). It was tested nowhere.

## Recommendation

Take the law into Stellune for phases of 30° to 150° and heights over 20°, with its intervals of 68 and 95 % told on the card and not hidden in one number; outside that range go on saying that it is not known. Carry the 0.13 mag between the cameras as an error of the level. This is for the user to decide, and nothing was merged.

## The criteria

|  | Criterion | Found |  |
|---|---|---|---|
| C1 | 25 passes and 8 windows in each sample | 66 in 38 and 57 in 29 | holds |
| C2 | bias within ± 0.20 mag | −0.10 (−0.20 … +0.01) | holds |
| C3 | 68 % hold 58–78 %, 95 % hold 90 % or more | 70 % (62 % … 78 %) and 95 % | holds |
| C4 | 68 % interval ± 0.7 mag at most | ± 0.46 | holds |
| C5 | MASCOT less ALPACA within ± 0.20 mag, 5 passes | −0.13 (−0.18 … −0.07) on 51 | holds |
| C6 | the law beats distance alone | P, by 30 % | holds |
| C7 | a range of phase with 8 passes and a bias within ± 0.35 mag | 30°–150° | holds |

## Two samples

- Training: 66 passes in 63 nights and 38 windows, 705 samples.
- Validation: 57 passes in 54 nights and 29 windows, 562 samples.
- Leak: the residuals of 40 pairs of passes one night apart go together by −0.19 (p = 0.8860). No leak is found, and the verdict is taken from the split by nights.

## The laws

CRPS is the mean error of a told distribution, mag; less is better. In training, windows were left out in turns.

| Law | Free | Training CRPS | Validation CRPS | r.m.s. | Bias (95 %) | in 68 % | in 95 % |
|---|---|---|---|---|---|---|---|
| D distance alone | 1 | 0.363 | 0.392 | 0.69 | −0.18 (−0.33 … −0.04) | 67 % | 91 % |
| **P line in phase** | 2 | 0.244 | 0.274 | 0.51 | −0.10 (−0.20 … +0.01) | 70 % | 95 % |
| P2 parabola in phase | 3 | 0.244 | 0.273 | 0.51 | −0.09 (−0.20 … +0.01) | 70 % | 95 % |
| L05 line of 2005, as published | 0 | 0.672 | 0.593 | 1.02 | +0.87 (+0.75 … +0.98) | 66 % | 100 % |
| S05 white ball with the level of 2005 | 0 | 0.452 | 0.491 | 0.86 | +0.36 (+0.20 … +0.52) | 57 % | 97 % |
| E6 the estimate on the card | 0 | 0.299 | 0.287 | 0.52 | +0.17 (+0.07 … +0.27) | 75 % | 95 % |
| G1 phase, Sun over the orbit’s plane | 3 | 0.240 | 0.270 | 0.51 | −0.09 (−0.19 … +0.01) | 71 % | 93 % |
| G2 phase, observer from straight down | 3 | 0.244 | 0.274 | 0.51 | −0.10 (−0.20 … +0.01) | 70 % | 95 % |
| G3 phase, observer from the flight | 3 | 0.243 | 0.272 | 0.51 | −0.09 (−0.20 … +0.01) | 70 % | 95 % |
| G4 phase, height in the sky | 3 | 0.245 | 0.274 | 0.51 | −0.10 (−0.20 … +0.01) | 70 % | 95 % |
| G5 phase, free power of the distance | 3 | 0.245 | 0.274 | 0.51 | −0.10 (−0.20 … +0.01) | 70 % | 95 % |
| G6 phase, year | 3 | 0.246 | 0.274 | 0.51 | −0.10 (−0.20 … +0.00) | 70 % | 95 % |
| B ball, wings and box | 5 | 0.245 | 0.240 | 0.46 | −0.12 (−0.21 … −0.03) | 75 % | 97 % |

| From | To | CRPS in training | Gain on validation | Difference, 95 % |  |
|---|---|---|---|---|---|
| D | P | −0.1191 | 30.1 % | −0.1891 … −0.0545 | **taken** |
| P | P2 | +0.0006 | 0.2 % | −0.0019 … +0.0010 | not taken |
| P | G1 | −0.0037 | 1.4 % | −0.0153 … +0.0084 | not taken |
| one width | the residuals | −0.0023 | −1.1 % | −0.0018 … +0.0079 | not taken |
| one width | width by phase | −0.0027 | 1.3 % | −0.0086 … +0.0012 | not taken |

![The laws](laws.svg)

![Passes by phase](phase.svg)

### By the other split (whole windows)

73 passes in 71 nights and 27 windows, 768 samples against 50 passes in 46 nights and 20 windows, 499 samples. Chosen: line in phase. Bias +0.08, in 68 % 71 %, in 95 % 98 %, CRPS 0.259.

| Law | Free | Training CRPS | Validation CRPS | r.m.s. | Bias (95 %) | in 68 % | in 95 % |
|---|---|---|---|---|---|---|---|
| D distance alone | 1 | 0.375 | 0.380 | 0.66 | +0.16 (+0.00 … +0.32) | 63 % | 97 % |
| **P line in phase** | 2 | 0.260 | 0.259 | 0.46 | +0.08 (−0.03 … +0.18) | 71 % | 98 % |
| P2 parabola in phase | 3 | 0.261 | 0.258 | 0.46 | +0.08 (−0.03 … +0.18) | 71 % | 98 % |
| L05 line of 2005, as published | 0 | 0.611 | 0.681 | 1.15 | +1.02 (+0.90 … +1.15) | 52 % | 100 % |
| S05 white ball with the level of 2005 | 0 | 0.476 | 0.460 | 0.80 | +0.39 (+0.24 … +0.54) | 64 % | 99 % |
| E6 the estimate on the card | 0 | 0.286 | 0.304 | 0.54 | +0.28 (+0.18 … +0.39) | 68 % | 95 % |
| G1 phase, Sun over the orbit’s plane | 3 | 0.257 | 0.252 | 0.46 | +0.06 (−0.04 … +0.17) | 75 % | 95 % |
| G2 phase, observer from straight down | 3 | 0.260 | 0.258 | 0.46 | +0.07 (−0.03 … +0.18) | 70 % | 98 % |
| G3 phase, observer from the flight | 3 | 0.257 | 0.256 | 0.46 | +0.08 (−0.03 … +0.18) | 72 % | 98 % |
| G4 phase, height in the sky | 3 | 0.260 | 0.259 | 0.46 | +0.07 (−0.03 … +0.18) | 71 % | 98 % |
| G5 phase, free power of the distance | 3 | 0.260 | 0.259 | 0.46 | +0.07 (−0.03 … +0.18) | 71 % | 98 % |
| G6 phase, year | 3 | 0.262 | 0.259 | 0.46 | +0.07 (−0.03 … +0.18) | 71 % | 98 % |
| B ball, wings and box | 5 | 0.238 | 0.246 | 0.44 | +0.07 (−0.03 … +0.16) | 70 % | 98 % |

## Where it holds

On validation passes, by the chosen law. The range that can be promised: phases of 30° to 150°.

|  | Passes | Bias (95 %) | r.m.s. | in 68 % | in 95 % |
|---|---|---|---|---|---|
| phase 0°–30° | 5 | −0.01 (−0.17 … +0.12) | 0.16 | 100 % | 100 % |
| phase 30°–60° | 12 | −0.18 (−0.30 … −0.05) | 0.29 | 90 % | 100 % |
| phase 60°–90° | 27 | −0.06 (−0.18 … +0.06) | 0.34 | 79 % | 99 % |
| phase 90°–120° | 40 | −0.04 (−0.18 … +0.10) | 0.49 | 64 % | 94 % |
| phase 120°–150° | 32 | −0.25 (−0.41 … −0.09) | 0.66 | 58 % | 92 % |

|  | Passes | Bias (95 %) | r.m.s. | in 68 % | in 95 % |
|---|---|---|---|---|---|
| 0–600 km | 19 | −0.13 (−0.27 … +0.02) | 0.38 | 74 % | 99 % |
| 600–900 km | 50 | −0.03 (−0.15 … +0.10) | 0.52 | 63 % | 94 % |
| 900–3000 km | 47 | −0.13 (−0.29 … +0.00) | 0.58 | 69 % | 95 % |
| 20°–35° high | 55 | −0.11 (−0.25 … +0.02) | 0.59 | 64 % | 92 % |
| 35°–60° high | 25 | −0.08 (−0.24 … +0.06) | 0.42 | 73 % | 98 % |
| 60°–90° high | 8 | −0.15 (−0.37 … +0.08) | 0.37 | 75 % | 100 % |
| the Moon up | 27 | −0.08 (−0.23 … +0.08) | 0.51 | 69 % | 93 % |
| no Moon | 30 | −0.11 (−0.25 … +0.02) | 0.52 | 71 % | 97 % |
| 2023 | 7 | −0.08 (−0.33 … +0.10) | 0.51 | 75 % | 97 % |
| 2024 | 11 | −0.05 (−0.31 … +0.18) | 0.47 | 65 % | 97 % |
| 2025 | 19 | −0.17 (−0.37 … +0.02) | 0.57 | 69 % | 92 % |
| 2026 | 20 | −0.06 (−0.21 … +0.10) | 0.48 | 72 % | 96 % |

![Residuals](residuals.svg)

## Three kinds of error

|  | mag | How |
|---|---|---|
| **Instrument**: stars of a picture about its zero point | 0.060 | median of the held-out r.m.s., one star |
| stars near the trail | 0.010 | median size of their mean, 230 pictures |
| MASCOT less ALPACA | −0.13 ± 0.20 | 51 passes; the scatter is that of passes. Not taken out anywhere |
| colour of the station ± 0.3 in B − V | 0.013 | the colour is not known |
| one second | 0.016 | noise along the trail |
| **Extraction**: sums half as wide again | 0.013 | median over pictures |
| from a picture to the next | 0.133 | 82 pairs in one pass, slope of the law taken out; for one picture, calibration in it |
| **The station**: between passes | 0.32 | over the line in phase, less the step above |
| within a pass | 0.35 | samples of 10 s about the line with the pass’s own shift |

The clock of the camera: 223 pictures tell it, +0.08 s in the median, from −5.99 to +4.16 s. Geometry is taken by the place on the trail, so it moves no magnitude. The air and the lens together take 0.60 mag at 30° and 0.15 at 60° more than at the zenith; the stars of a picture cannot part the two. Where MASCOT's shutter was open longer than it says, its stars got more light and the station comes out too faint by the same: 0.01 mag in the median of 30 passes that show both ends. That is told beside the difference (cameras.csv) and not taken out of it.

![The two cameras](cameras.svg)

## The edge of the shadow

Fall from the level between 6 and 10 radii, slope of the line in phase taken out, mag, against the height of the Sun's centre over the limb of the solid Earth, in radii of the Sun. 49 validation passes follow the curve of the training to 0.24 mag r.m.s. from 1 to 6: by the protocol (8 passes, 0.3 mag) it **holds**.

| Height | Training | Median | 68 % | Validation | Median | Without air |
|---|---|---|---|---|---|---|
| 6.0 | 53 | −0.00 | −0.11 … 0.02 | 48 | −0.02 | 0.00 |
| 5.5 | 52 | −0.01 | −0.11 … 0.03 | 48 | −0.02 | 0.00 |
| 5.0 | 50 | 0.01 | −0.14 … 0.06 | 47 | −0.02 | 0.00 |
| 4.5 | 49 | 0.01 | −0.13 … 0.07 | 45 | 0.01 | 0.00 |
| 4.0 | 47 | 0.05 | −0.10 … 0.13 | 40 | 0.06 | 0.00 |
| 3.5 | 46 | 0.16 | 0.00 … 0.29 | 36 | 0.20 | 0.00 |
| 3.0 | 41 | 0.41 | 0.26 … 0.55 | 35 | 0.40 | 0.00 |
| 2.5 | 41 | 0.77 | 0.62 … 0.98 | 33 | 0.80 | 0.00 |
| 2.0 | 39 | 1.29 | 1.16 … 1.60 | 32 | 1.35 | 0.00 |
| 1.5 | 36 | 1.93 | 1.71 … 2.24 | 31 | 1.98 | 0.00 |
| 1.0 | 31 | 2.66 | 2.38 … 2.82 | 27 | 2.57 | 0.00 |
| 0.5 | 23 | 3.11 | 2.77 … 3.26 | 21 | 3.08 | 0.24 |
| 0.0 | 19 | 3.41 | 3.15 … 3.83 | 16 | 3.40 | 0.75 |
| −0.5 | 9 | 3.82 | 3.36 … 3.94 | 9 | 3.71 | 1.77 |
| −1.0 | 5 | 4.35 | 4.12 … 4.44 | 7 | 3.88 | dark |

![The shadow](shadow.svg)

## Flashes

36 in 242 minutes in the whole Sun: 0.149 a minute (95 %: 0.097 … 0.206), on 27 passes of 151. Median size 0.84 mag, the largest 1.92; 3 s long in the median. A glint that lasts 10 s or more is not counted here, but it is in the samples of the law. Seconds fainter by as much, which nothing should make: 56; that is how many of them may be faults. What is shorter than half a second does not show in a median of a second.

| UTC | Phase | Brighter by | V | Seconds |
|---|---|---|---|---|
| 2025-12-10 08:12:54 | 81° | 1.92 | −4.23 | 3 |
| 2023-12-11 00:35:34 | 103° | 1.84 | −3.31 | 4 |
| 2026-12-08 08:26:10 | 102° | 1.82 | −3.31 | 3 |
| 2026-02-05 00:35:11 | 59° | 1.46 | −4.27 | 8 |
| 2026-12-05 01:02:31 | 99° | 1.44 | −3.57 | 2 |
| 2026-03-14 09:23:40 | 138° | 1.43 | −2.89 | 7 |
| 2024-04-08 09:38:46 | 137° | 1.42 | −0.88 | 2 |
| 2026-12-08 08:25:47 | 99° | 1.41 | −3.11 | 4 |
| 2025-06-07 09:27:48 | 133° | 1.36 | −2.75 | 7 |
| 2023-04-11 09:22:08 | 134° | 1.35 | −3.14 | 10 |
| 2026-12-05 01:02:16 | 100° | 1.29 | −3.64 | 5 |
| 2024-08-06 10:10:30 | 144° | 1.27 | −1.79 | 6 |

## Is the sample enough

| Training passes | CRPS on validation | 68 % of draws |
|---|---|---|
| 5 | 0.338 | 0.282 … 0.361 |
| 8 | 0.297 | 0.279 … 0.315 |
| 12 | 0.285 | 0.272 … 0.301 |
| 18 | 0.280 | 0.270 … 0.285 |
| 27 | 0.279 | 0.274 … 0.284 |
| 40 | 0.277 | 0.272 … 0.282 |
| 60 | 0.275 | 0.273 … 0.277 |
| 66 | 0.274 | 0.274 … 0.274 |

Passes scatter by 0.35 mag. The level to 0.1 mag (one sigma) takes 25 passes, a coverage of 68 % known to ± 5 % takes 88 on validation. More passes make the law surer, not a pass: 0.35 mag stay.

![Learning](learning.svg)

## The same with other choices

They decide nothing; they show on what the answer hangs.

|  | Passes | Chosen | Bias | in 68 % | in 95 % | CRPS |
|---|---|---|---|---|---|---|
| all, as above | 123 | P | −0.10 | 70 % | 95 % | 0.274 |
| stars to 0.10 mag, as in the trial | 116 | P | −0.09 | 69 % | 94 % | 0.278 |
| without the Moon | 78 | P | −0.14 | 66 % | 95 % | 0.275 |
| 30° high or more | 74 | G3 | −0.11 | 60 % | 95 % | 0.244 |
| from 2024 on | 110 | P | −0.11 | 69 % | 94 % | 0.278 |
| every detector, full pixels as they came | 153 | B | −0.13 | 75 % | 96 % | 0.242 |

## The hypotheses

|  | Said | Found |
|---|---|---|
| H1 | phase tells something | yes: 30.1 % of the CRPS |
| H2 | the line of 2005 is too bright | yes, by 0.87 mag |
| H3 | what is left is a shift of a whole pass | not shown: 0.35 between, 0.35 within, 0.13 by the measurement |
| H4 | how it stands takes a part of it away | not shown: the best, phase, Sun over the orbit’s plane, gave 1.4 % |
| H5 | one curve at the edge of the shadow | yes |

## What stays uncertain

- The colour of the station is taken to be the Sun’s. ALPACA’s filter is 400 to 700 nm and no V; the stars turn one into the other.
- MASCOT has no filter and sees a star in a pixel or two. Its difference is told and not explained.
- One place on the Earth. Where passes at Paranal do not go (geometry, hours, seasons), nothing is known.
- Passes below 20°, by day and in bright twilight are not in it.
- How the station was really turned on each day, and what was docked, is not in the data; the box supposes that it keeps one side to the Earth.
- 8 pictures on which it was not seen, and seconds left out as full, take part only as counts.

## Data

Based on data obtained from the ESO Science Archive Facility, programmes 60.A-9300(B) (ALPACA) and 60.A-9300(A) (MASCOT), CC BY 4.0. Every picture has its link and SHA-256 in [pictures.csv](pictures.csv). The way of the station: NASA’s public trajectory (branch `data/orbits`). Stars: HYG (CC BY-SA 4.0) and Gaia DR4 (ESA/Gaia/DPAC). The line of 2005: R. Eberst and T. Molczan, [SeeSat-L](http://www.satobs.org/seesat/Aug-2005/0114.html).

Files: [samples.csv](samples.csv) (the catalogue, 10 s each), `seconds.csv.gz` (each second), [pictures.csv](pictures.csv), [excluded.csv](excluded.csv), [cameras.csv](cameras.csv), [shadow.csv](shadow.csv), [flashes.csv](flashes.csv), [result.json](result.json). The pictures of each trail are in the artifacts of the run for 90 days.
