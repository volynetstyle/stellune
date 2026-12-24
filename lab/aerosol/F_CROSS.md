# F between stations: what three depths of the direct Sun leave open

A result of its own, 24 December 2026. It does not depend on any form of the aerosol, none was trained, and it stands whether or not one ever is. Rule: section 7.2 of [PREREGISTRATION.md](PREREGISTRATION.md) with amendment 8, fixed before the computation (CI 51557546433). Training stations only; the test stations are closed.

> **Historical: computed before amendment 9.** F_local and F_cross stand on sizes whose first and last were counted by half, where AERONET counts them in full. The numbers are kept as they were found. **Whether they hold with the ends mended has not been tested;** in 7.1 the mending moved the rings of dust by up to 0.8 %, and those of all sites by 0.2 % in the mean. F is computed again only when its conditions are met.

**The question.** Somebody knows only how much the air dims the direct Sun at three wavelengths. How well can the light of the sky be known from that?

**The answer.** Within 30° of the Sun, not to 5 %: at least a fifth to a third of the errors must exceed it on these days, whatever is computed from the three depths. Beyond 30° this sample does not decide.

## What was compared

Two days of two different stations whose three measured depths agree within the error of measurement, 0.01 over the air mass. Both skies are computed from AERONET's full description of the particles, with the same transport, ground, gases and depths, so only the kind of the particles differs. δ is half the difference of the two skies. 55 pairs, each day in one of them at most; 23 are of different airs. Tables between AERONET's four bands: MOPSMAP's spheroids.

Median, 95th percentile and the share of δ above 5 %, over pairs, directions and the 13 bands of 392 to 692 nm, Sun at 30°:

| from the Sun | F_local: one station within the hour, 144 pairs | F_cross: two stations, 55 pairs |
|---|---|---|
| 3–6° | 1.0, 4.2, 3 % | **7.1, 31.7, 61 %** |
| 6–10° | 0.7, 2.8, 2 % | **5.6, 20.4, 55 %** |
| 10–30° | 0.6, 2.6, 1 % | **3.9, 14.4, 39 %** |
| 30–80° | 0.5, 1.9, 0 % | **1.8, 7.3, 12 %** |
| 80–120° | 0.4, 2.0, 0 % | **1.3, 6.2, 8 %** |

Other heights of the Sun, F_cross:

| Sun | 3–6° | 6–10° | 10–30° | 30–80° | 80–120° | 120–180° |
|---|---|---|---|---|---|---|
| 60° | 7.2, 31.6, 61 % | 5.5, 20.0, 54 % | 3.8, 14.1, 38 % | 1.9, 7.4, 13 % | - | - |
| 15° | 7.2, 32.0, 61 % | 5.7, 20.9, 55 % | 4.1, 14.9, 41 % | 2.0, 8.2, 14 % | 1.3, 6.7, 10 % | 1.2, 6.7, 9 % |
| 5° | 7.0, 32.4, 60 % | 5.3, 21.8, 52 % | 3.9, 14.8, 40 % | 2.0, 9.6, 16 % | 1.4, 8.0, 10 % | 1.2, 7.9, 9 % |

Colour, half of Δu'v', Sun 30°, 95th percentile against the limit of 0.004: 0.0096, 0.0068, 0.0044, 0.0029, 0.0022 from the innermost ring outwards.

The two columns answer different questions and are never subtracted from one another. F_local holds the noise of the inversion and what the air did within the hour; it does not hold the difference of two instruments.

## The least share of errors

Of a pair, one day at least is off by δ or more. So for any answer that is the same for both days, at least **half** the share of δ above 5 % is above 5 %, and 95 % of the days cannot be nearer than the 90th percentile of δ (`tools/least.py`). The gate of section 7.2 allows 5 % of errors beyond 5 %.

| from the Sun | least share of errors above 5 % (the four Suns) | 90 % interval, stations drawn anew | least 95th percentile | may a function of three depths pass? |
|---|---|---|---|---|
| 3–6° | **31 %** (30–31) | 21–36 % | 24 % | **no** |
| 6–10° | **27 %** (26–28) | 17–34 % | 16 % | **no** |
| 10–30° | **20 %** (19–20) | 11–29 % | 12 % | **no** |
| 30–80° | 6 % (6–8) | 2–14 % | 5.6–6.6 % | not settled |
| 80–120° | 4 % (4–5) | 0–11 % | 4.4–5.0 % | not settled |
| 120–180° | 5 % (Sun at 15 and 5°) | 0–12 % | 4.7 % | not settled |

The airs are taken together; 55 pairs are too few to part them as section 7.2 does. These are floors, not forecasts: a real function has to serve all days at once and will do worse. "No" is said of these days and of the 5 % of section 7.2, not of every sky.

## What is shown and what is not

**Shown: the inputs cannot be told apart by measurement.** The depths of the two days differ by less than the instrument's error, by 0.77 of what is allowed in the middle pair. Whoever has only such a measurement, and gives like answers to inputs that he cannot tell apart, makes the errors above.

**Not shown: that exactly equal depths give different skies.** The two are not the same statement, and the first is no proof of the second.

- The measured depths of a pair are close and not equal. A function could in principle answer differently within the error of measurement; it would then answer to noise.
- In the computation the second day's particles are given the first day's depths. That makes the depths of the two skies equal, but the second sky is then put together: its particles' own spectrum differs from the one it is given, by up to the error allowed.
- Among the pairs δ does not grow with the distance of the depths: rank correlations of -0.12 to +0.22, none of them distinguishable from zero. There is **no sign** that it would vanish at equal depths. That is no proof either: the nearest pairs are still a third of the allowed distance apart.

F_exact, for depths that are truly equal, is a separate question and has not been computed.

## Reservations

- **55 pairs.** The median is firm. The 95th percentile rests on two or three pairs. The intervals above come from drawing the stations anew, for one station is in up to 18 pairs.
- **Which air it is.** 14 stations of the 15 are in the pairs; no day of Mongu found a partner. Tahiti, Ascension Island and Midway hold 44 of the 110 days. The stations of dust and of burning are nearly absent: Dakar has two days, Banizoumbou, Solar Village and Abracos Hill one each. The result speaks of clean and moderately hazy air.
- **Little aerosol.** The depth at 440 nm is 0.07 in the middle pair, 0.03 to 0.30 in nine of ten. There the error of 0.01 is a seventh of the depth, so the spectrum says less than it would on a hazy day, and AERONET's own inversion is weaker. The other way round, little aerosol also means little of its light in the sky. In the nine pairs with a depth of 0.15 and more, the share beyond 30° is larger (18 to 31 %), not smaller. Nine pairs settle nothing.
- **Calibration of the stations.** AERONET takes 5 % for the error of its radiances (the lamp alone is under 3 %). If two instruments were independently off by that much, δ would exceed 5 % in 16 % of the pairs by the scale alone, and in 2 % with an error of 3 % (arithmetic; an inversion passes the error on only in part). Beyond 30° we find 8 to 16 %. **So there the whole of F_cross could be calibration**, and it cannot be told apart from a true difference in absorption. Within 30° we find 38 to 61 %, which a scale does not explain.
- **Shape and scale.** If every pair is freed of its common factor (the mean beyond 30°, band by band), the least share beyond 30° falls to 1.5 % or less and the median of δ to 0.7 % or less: the two skies there have the same shape. Within 10° hardly anything changes: 28 to 31 % and 23 to 26 %; from 10 to 30° it falls to 12 to 15 %. **Near the Sun the shape itself is not known from the three depths.** This was looked at after the result and decides nothing.
- **Pointing and field of view** act on the shape near the Sun and are not taken out. Two inversions within the hour differ there by 1 % only, but they share the instrument.
- **The air of the place does not help much:** pairs of the same air differ as much as pairs of different airs (58 and 65 % above 5 % at 3–6°).
- Not in it: twilight (`DAY ONLY`), clouds, heights of the layers, other grounds.
- It is to be computed again with our own table of spheroids once that is accepted.
