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
