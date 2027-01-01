# The light of the space station

Written before any number of it was computed; the figures named below had been looked at, which is how they were chosen. What came out stands at the end, and nothing above it is changed afterwards
but by a dated note.

## What is decided by it

Whether Stellune may show the space station with a brightness, and with which error stated. Three ends are possible:

1. **Calibrated.** Measurements of the station as it is today give its light at a distance and a phase angle, and other
   measurements that took no part confirm it. Then it may be drawn.
2. **One anchor.** There is one good measurement, and nothing independent to confirm it at night. Then it is not drawn;
   what is missing is named.
3. **Nothing.** What has been published contradicts itself. Then it is not drawn.

The brightness of 2005 (−1.3 mag at 1000 km and 90°) is a baseline of history and decides nothing by itself: the station
has grown since.

## What has been measured

| | What | Where the numbers are | Use |
|---|---|---|---|
| E | 47 estimates by the naked eye of one observer, R. Eberst, December 2002 to July 2005, at night, phases 16° to 138°. The observer's own word: "indicative", not "quality data" | [T. Molczan, SeeSat-L, 8 August 2005](http://www.satobs.org/seesat/Aug-2005/0114.html): a line of 0.4215 mag/rad through −1.95, R² 0.18 | baseline |
| H | One pass by day over Sydney in January 2024, r′, some 360 images, calibrated on stars to 0.05 mag, phases 76° to 157° | [Caddy & Spitler 2025](https://doi.org/10.1007/s40295-025-00502-w), figure 16, CC BY 4.0. Data only on request | the anchor |
| G | One pass by day over Sydney in 2023, g′, some 45 images. "Preliminary", "rough" in the words of its authors | [Caddy, Spitler & Ellis 2024](https://arxiv.org/abs/2405.16465), figure 11 | against H |
| M | Five passes at night over Sydney in June 2025, four in the light of the Moon alone, one at the edge of the shadow, no filter | [Caddy et al. 2026](https://arxiv.org/abs/2609.07057), medians and a histogram | a look |
| T | MMT-9: V to 0.1 mag, ten times a second, every clear night since 2014. Whether the station is in it is not known | its [database](http://mmt9.ru/satellites/) may be used with a citation, but its robots.txt forbids programs to read it. A person has to | not had |
| S | SCORE of the IAU | its interface gives no observation of 25544 | empty |

## The model, and the two numbers it has

A ball that scatters as Lambert's law says, grey. Sunlight comes to it from the Sun, and again from the sunlit Earth, which is
a Lambert sphere of one albedo. Two numbers are free: S, the geometric albedo of the ball times its cross-section, m²; and A, the
albedo of the Earth under it. The place, the distance, the phase and the height of the Sun there are not free: they come from
NASA's trajectory. The station is not a ball. The model is the plainest that holds both lights, and is here to be tested.

## Gates, set before the numbers

- **G1, the day.** The trajectory has one pass over the observatory in January 2024 whose phase angles agree with the colours of
  figure 16 within 3° from its first minute to its last. Its time may be off by 5 s.
- **G2, the day's light.** With S and A fitted to H, the residuals are 0.3 mag at most (r.m.s. of bins of 10 s), and A is between
  0.1 and 0.7. Sunlight alone is fitted beside it, to see whether the Earth's light is needed.
- **G3, other passes.** With S and A as they came from H:
  - at night the mean of the model over the sky at 90° of phase is between −1.0 and −3.0 mag at 1000 km: as bright as in 2005 or
    brighter by what the station has grown, no more;
  - along the phases of E, 30° to 130°, the model's slope is within 0.5 mag/rad of its 0.42;
  - G is told within 0.5 mag in the mean. It is rough by its authors' word, so a failure of this alone is written down but does not
    close anything.
- Calibrated (end 1) needs G1, G2, G3 and, over that, a measurement **at night of the station of today**. None is in the table.
  So the best that this stage can reach by itself is end 2; what it finds is whether H is fit to be an anchor, and what may be left
  out.

## What may be left out

The user asks to prove under which conditions the lesser lights can be neglected. For the ball, and for a plate that faces the
Earth, at all places of the sky over 10° where the station is sunlit while the Sun is 6° to 18° under the observer's horizon:
the light of the Earth, of the full Moon, and of the Earth under the full Moon, as shares of the direct sunlight. What changes the
light by less than 0.05 mag everywhere may be left out; the rest is named with its worst share.

## Budget

Two runs of the lab, two minutes each, and an hour. If G1 fails the anchor is lost and the stage stops. No new model, no
third parameter, no shape of the station: a form with more freedom than the data hold would only repeat them.

## What came out (2 January 2027)

One run of [light.mts](light.mts); two before it stopped at a missing file and at a flag of Node, without a number.

**G1 holds.** The pass of figure 16 is that of 24 January 2024, 10:15 to 10:21 by UTC + 10. Its colours agree with NASA's trajectory
within 0.28° r.m.s. and 0.71° at most, its clock within 1 s; the next best day is 16° off. The 18 on the axis of the figure is not
the day. So the anchor has a place, a distance and a phase at every point.

**G2 fails.** Both lights together follow the six minutes to 0.29 mag, sunlight alone to 1.56 mag. But the fit asks for an Earth of
albedo 1.86, and there is none. By day the Sun stands above the station and the observer below it: the faces that are seen are lit by
the Earth, and a ball shows more of its sunlit side than the station does. What was measured is the underside of the station in the
light of the Earth.

**G3 fails.** Carried over to the night the fit gives +0.88 mag at 1000 km and 90° where the eye saw −1.29, and a slope of 1.55 mag/rad
for 0.42. The day of G was not found in the trajectory from February to September 2023 (the nearest is 13° off); it was not binding
and was not looked for further.

**M** decides nothing. On 11 June 2025 the station shone whole only up to 08:54:30 UTC, lower than 27°; the brightest measurement is
2.70 mag, where the line of E gives about −1. Whether the tracking began later or the detector was full is not said, and its authors call
their magnitudes lower limits.

So this stops here, by its own rule. None of the three ends fits in its words: H is a good measurement and does not contradict the
others, but it is no anchor for the night. What follows from it is that of the second and the third: **the station is not drawn with a
brightness.**

### What may be left out

More light than direct sunlight gives, mag, where the station is sunlit and the Sun 6° to 18° under the horizon. The first two columns
are a ball over an Earth of albedo 0.3; the last two have the Earth's light 6.2 times as strong, as the day pass shows the station to take it.

| Phase | Ball, median | Ball, worst | As by day, median | As by day, worst |
|---|---|---|---|---|
| under 90° | 0.001 | 0.003 | 0.004 | 0.02 |
| 90°–100° | 0.000 | 0.006 | 0.00 | 0.04 |
| 100°–110° | 0.001 | 0.014 | 0.01 | 0.08 |
| 110°–120° | 0.001 | 0.035 | 0.01 | 0.20 |
| 120°–130° | 0.003 | 0.090 | 0.02 | 0.47 |
| 130°–140° | 0.008 | 0.21 | 0.05 | 0.93 |
| 140°–150° | 0.029 | 0.48 | 0.17 | 1.6 |

- **The Moon, and the Earth under the Moon: always**, while any part of the Sun shines on the station. At worst 0.0011 and 0.000006 mag.
  In the Earth's shadow they are all there is, and make some 12 mag: nothing for the eye.
- **The Earth under the Sun: up to a phase of 100°.** Beyond it, low on the sunward side of the sky (27 % of the places looked at), it
  has to be carried, and by day it is most of the light.

### What is missing

Calibrated photometry of the station of today in sunlight at night: some ten passes over phases from 30° to 130°, each to 0.15 mag. The
estimates of E scatter by 0.50 mag about their line, so ten passes would give the mean to 0.16 mag.

## Corrections (2 January 2027, after a review)

Three sentences above said more than was shown. They stay where they are; this is what holds.

**The Moon at the edge of the shadow.** "Always, while any part of the Sun shines on the station" was wrong: the table had been worked out
for the whole Sun only. In the penumbra direct sunlight goes to zero and the Moon does not. Worked out now for 1262 places at the
edge of the shadow: the full Moon and the Earth under it add 0.05 mag only when the Sun's share has fallen below 2.5 · 10⁻⁴, and the station is
then at least 9.0 mag fainter than in the whole Sun. So there are two statements. In the whole Sun the Moon can be left out to 0.001 mag.
In the penumbra it cannot be left out of the ratio, but what it changes is too faint for the eye. The sunlight that the air bends into the
shadow is not in this model either, and has to be looked at before anything is said of the last seconds.

**The Earth's light up to 100°.** This holds for the two bodies that were tried: the ball, also with the Earth's light 6.2 times as strong, and
a plate that faces the Earth (0.025 mag at most). It is no proof for the station. A plate can be turned at any phase above 0° so that the
side which is seen has no Sun at all, and then the Earth gives all of its light; over 100° the plate above is so in 31 places of 406. What can be relied
on is another thing: a law that is measured on passes at night has the Earth's light of such passes in it. It need not be separated
there. It may not be carried to the day.

**Ten passes.** 0.16 mag is the error of the mean of ten passes that scatter by 0.50 mag. It is not the error of a pass. The next one is
then told to ±0.56 mag in 68 cases of 100 and ±1.21 mag in 95, and more passes do not make that smaller than the scatter itself. What Stellune may
promise is the second pair of numbers. How that is to be got and tested is in [OBSERVING.md](OBSERVING.md).

**Calibrated photometry at night was found after all**, in the pictures of the whole sky that ESO takes on Paranal: [PARANAL.md](PARANAL.md).
