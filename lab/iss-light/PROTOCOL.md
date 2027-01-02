# The brightness of the station on all of ALPACA's pictures: the protocol

Written on 2 January 2027, after the six pictures of the [trial](PARANAL.md) and before any other picture was fetched. The user asked for this study
and lifted for it the rule that no computing run is started without them. Nothing below is changed after a result; what turns out to be wrong is corrected by a dated
note at the end, with what it changes.

## Question

With what error, found on passes that took no part, can Stellune tell how bright the space station will look, and for which phases, distances and heights?

**What is built by the answer.** The card of a pass now shows an estimate that six pictures gave (V = −0.67 + 0.0153 (φ − 90°) + 5 log₁₀(d / 1000 km), ± 1 mag). It can be
replaced by a measured law with its intervals, be kept as an estimate, or be taken away. Nothing of this goes into master by this study.

## Hypotheses

- **H1.** The phase angle tells something over the distance: the brightness falls with it, on passes that took no part.
- **H2.** The line of 2005 (−1.9506 + 0.4215 φ[rad]) is too bright for the station as ALPACA sees it.
- **H3.** What is left is mostly a shift of a whole pass and not noise of the measurement. So more passes do not make the interval of a single pass narrower.
- **H4.** How the station stands to the Sun and the observer (faces of a box that keeps its side to the Earth, wings turned to the Sun) takes away a part of that shift.
- **H5.** At the edge of the shadow the light falls along one curve of the Sun's height over the Earth's limb, the same for all passes.

Each can come out false, and a refusal to give a law is a result like any other.

## The pictures

Every picture of ALPACA from 1 January 2023 to 1 January 2027, 00:00 UTC, in which the sunlit station (limb of the Earth 1.5 radii of the Sun away or more) is
20° high or more for 10 s or more, with the Sun lower than −12°. The Moon excludes nothing beforehand: the gates below decide. What is not taken is listed with its reason.
Of MASCOT every picture in the same passes. The closing date makes the list the same on each run.

## Two samples, by whole nights

- A night is the whole number of the Julian day, which changes at 12 UTC, by day on Paranal. So no pass is cut in two. **Even: training. Odd: validation.**
- The nights of the six trial pictures are training whatever their number: the rules were made on them.
- **Leak.** Nights that follow each other have nearly the same geometry, and the station may stand in the same way. The test: the mean product of the residuals
  of passes one night apart, against 5000 shufflings of the passes. If p < 0.05 the samples leak, and the verdict is then taken from a second split, which is worked out
  in any case: windows of visibility (nights with gaps of 10 days or more between them) whole and in turns, those with a trial picture in training.
- Validation is looked at by the program once, when all is measured. The program is tried on training nights and on invented passes only.

## Three kinds of error, held apart

| Kind | What it is | How it is found |
|---|---|---|
| Instrument | zero point, air, colour, full pixels, clock | held-out stars of the same picture; stars near the trail; MASCOT less ALPACA; both ends of the trail against the clock |
| Extraction | width of the sum, ground, neighbours | sums half as wide again; the step between two pictures of the same pass that follow each other, with the slope of the law taken out (calibration is in it too) |
| The station | how it stands, what is unfolded, flashes | the scatter of passes less the two above |

## Gates of a picture, and why some are not those of the trial

| | Trial | Here | Why |
|---|---|---|---|
| Q1 place | 0.2° across | **the same** | the trial had 0.01° to 0.03° |
| Q1 time | ends within 0.5 s, or it fails | no gate; both ends within 1 s of each other, or the time is called unknown | the trial took the camera's clock for exact. It is off by up to 2.65 s, and MASCOT showed the way to be right. All geometry is taken by the place on the trail, which the clock does not move. The offset is listed for each picture |
| Q2 full | 1 % over 60 000 | **the same** for a picture; single full seconds are left out and listed as "brighter than" | a gate that drops the brightest pictures would make the law too faint; they are counted |
| Q3 stars | 0.10 mag r.m.s. | **0.15 mag** r.m.s. of the held-out stars | May 2024 had 0.120 from haze and agreed with MASCOT to 0.18. At 0.15, and some ten stars near the trail, the level is known to 0.05 mag, where passes scatter by 0.55: this adds 0.4 % to an interval. All is worked out with the 0.10 of the trial beside it |
| Q3 slope | 0.02 mag per mag | the same, or within twice its own error if that is more | under the Moon fewer stars are left, and the slope has an error that the trial did not meet |
| Q3 number | – | 30 stars in the fit or more, 15 held out | new: the eight terms of the zero point need them |
| Q4 sums | each second 0.05 mag | median of the picture 0.05 mag; single seconds off the median by more than 0.06 are left out; 30 % left out at most | the trial's rule for stars. Its misses were single seconds with something beside the trail; here it is said beforehand that they are dropped, and how many may be |
| Q5 enough | – | 10 good seconds | one sample is 10 s |
| Q6 camera | 0.20 mag for each pass | the same, over all passes: mean and scatter are told; **no picture is dropped by it** | a difference must not vanish by choosing |

A picture on which the sky is found and the station is not is no failure of the picture: the station may have been too faint. Those are counted apart.

## The law

Samples are medians of 10 s in the whole Sun: limb farther than 6 radii of the Sun (the light begins to fall at 4). Seconds near the shutter's ends are left out. Each pass
has the same weight in every score, however many samples it has; parameters are fitted with a shift of its own for each pass (random, variance from the data). Errors of scores
are found by drawing whole nights with replacement, 4000 times.

| | Law of V at 1000 km | Free |
|---|---|---|
| D | constant: distance alone | 1 |
| P | line in phase | 2 |
| P2 | parabola in phase | 3 |
| L05 | the line of 2005 as published | 0 |
| S05 | a white ball (Lambert) with the level of 2005 at 90° | 0 |
| E6 | the estimate that is on the card | 0 |
| G1–G6 | P and one more: height of the Sun over the orbit's plane (its size); angle at the station between the Earth and the observer; that between flight and observer; height in the sky; free power of the distance; year | 3 |
| B | light = ball + wings turned to the Sun + three pairs of faces of a box, all ≥ 0 | 5 |

Scores: CRPS (the mean error of a told distribution, mag), r.m.s., bias, coverage.

- **Which law.** Starting from D, a law with more freedom replaces the present one only if (a) in training, with whole windows left out in turns, its CRPS is lower,
  (b) on validation its CRPS is lower by 3 % or more, and (c) the interval of 95 % of the difference leaves out zero. Order: D, P, P2; then the best in training of G1–G6 and B against
  what was reached, once. One more step with two G together is not made.
- **Which distribution.** Gaussian of one width; the weighted residuals of the training themselves; Gaussian whose width goes with the phase. The second and third replace the first by the same rule.
  All are made from residuals of windows that took no part in the fit.

## When is it good enough

| | Criterion | Why this number |
|---|---|---|
| C1 | 25 passes or more in each sample, over 8 windows or more | the mean then is known to 0.55 / √25 = 0.11 mag |
| C2 | bias on validation within ± 0.20 mag | a third of the scatter; the difference between the cameras is as much |
| C3 | 68 % intervals hold 58 to 78 %, 95 % intervals hold 90 % or more, passes weighted alike | with some 40 passes the share has an error of 7 %: ± 10 is what such a sample can tell |
| C4 | the 68 % interval is ± 0.7 mag at most | the line of 2005 had ± 0.50; the card now says ± 1 |
| C5 | MASCOT less ALPACA is ± 0.20 mag at most in the mean, on 5 passes or more | the trial's gate |
| C6 | the law beats D, by the rule above | otherwise phase tells nothing and only a number is left |
| C7 | H-range: bins of 30° of phase with 8 passes or more in validation and a bias within ± 0.35 mag | the range that is promised is the longest run of such bins, and no more |

**Ends.** *Measured law*: C1 to C6 hold, and the range is that of C7. *An estimate, no more*: C1 holds and one or more of C2 to C6 do not; what failed is named, and the present words on the card stay or become weaker.
*Not enough*: C1 fails. The program writes the end by this table and by nothing else. Merging or changing the card is the user's.

## Apart from the law

- **Shadow.** The fall from the level in the whole Sun against the height of the Sun's centre over the limb of the solid Earth, in radii of the Sun; median over training passes in steps of half a
  radius. It holds if validation passes, 8 or more, follow it to 0.3 mag r.m.s. from 1 to 6.
- **Flashes.** A second brighter by 0.5 mag than the median of the 20 s around it, with nothing beside the trail. Told: rate for a minute in the Sun with its interval, size, length. Flashes stay in the samples of the law.
- **Enough?** The score on validation against the number of training passes, and how many passes an error of 0.1 mag and a coverage known to ± 5 % would take.

## Budget and stop

Fetching: 4 files at a time at most (ESO asks for 5 at most), three tries each. One full run of some 300 pictures, 4 h; tries on a few training pictures before it, 6 runs at most. What is measured is kept as artifacts for
90 days and not fetched again by the same program. After the full run the study is closed by its report. A new run is made only for a fault of the program, and told.

Pictures: ESO Science Archive Facility, programmes 60.A-9300(B) (ALPACA) and 60.A-9300(A) (MASCOT), CC BY 4.0. Way of the station: NASA.

## Notes before the full run (2 January 2027, after a try on six training passes, run 53216941054)

No brightness was looked at for these; they come from what the program could not find.

- **Another detector.** Until some day of 2023 ALPACA had 4096 × 4096 pixels, 24 to a degree. The trial knew 8750 only, and its lengths in pixels found no sky there, although the trail is plain on the
  picture. It gets lengths of its own, about half. Its pixels are called full at 50 000. The gates are the same, and the report tells 2023 apart.
- **The clock** can be off by more than 3 s, as far as was looked for the shutter's ends; now it is 6 s. Where an end is not sharp, 5 s are left out there.
- **Sky not found.** A picture with fewer than 60 stars in their places (10 on MASCOT) has cloud or dawn over it. It is listed as that and not as a picture without the station.
- The list has 203 passes on 351 pictures of ALPACA and 242 of MASCOT: 103 passes for training, 100 for validation.
- **The sums on the former detector** went over 0.21° in the second try, where the gates were made for sums over 0.154°, and its pictures failed Q3 by the slope of the stars (0.026 to 0.030). The sums now go over
  the same angles as on the new detector. The gate stays; if they still fail, the first part of 2023 is left out, and that is told.
- **MASCOT's shutter** is open longer than it says on some pictures. It is measured from both ends of the trail, told beside the difference of the cameras, and not taken out of it: C5 counts the difference as it comes.
- **The level before the shadow** is taken from 6 to 10 radii, near to it, not from the whole pass.
- **Full pixels.** The former detector really is full on bright passes (65 525 counts on 14 June 2023, V −3.2), and its pictures would fall out by how bright the station was. So: a detector of which more than 2 % of the
  otherwise good pictures fail Q2 takes no part in the law at all, by its kind and not by the brightness of a pass. Its pictures stay in the catalogue, marked, and the same study with them, full pixels as they came, is told among the
  other choices. Full is again 60 000 on both, as Q2 says; the 50 000 of the first note is withdrawn.
- **Long glints.** On 17 January 2025 the station was −3.2 for 10 s and fell by 4 mag in half a minute. That is measured and stays in the samples. Flashes as defined above are the short ones.
- The report is rehearsed on invented results of full size in each run, apart from the real ones.

## After the result (2 January 2027, run 53222139976)

The result stands as the program wrote it in [results/REPORT.md](results/REPORT.md); this was looked at afterwards, and no gate, law or number is changed by it.

- **"Not seen" is not "not there".** On the eight pictures of the gate "trail" the station is there, faint: V at 1000 km mostly +0.3 to +1.5, at phases over 110° and under 30° of height. The search for the trail asks for more light than that.
  Six of them are of the detector that the law was made with. With these and the seconds left out for their noise, the median of the samples at 120° to 150° goes from 0.21 to 0.27 mag, and nothing moves below 90°.
- **Two of the brightest glints are missing as well.** Q2 left out 10 December 2025 and 13 May 2026 (brighter than −5.4 at 1000 km) for 2 and 3 full seconds. They are 2 of 207, so the detector stayed in the law.
  The law does not tell how bright a glint can become.
- **The number of flashes is not to be used.** Seconds fainter by 0.5 mag than what is around them are more (56) than flashes (36). Many of them are the floor between two glints, so the count of the one does not test the other.
- **The box** (law B) did better on validation (CRPS 0.240 for 0.274) but not in training, where the rule looked first. It may be worth a study on new passes. It cannot be taken from this one.
