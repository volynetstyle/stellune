# When the Sun rises and sets around the Earth: the protocol

Written on 2 January 2027, before the program was run. Nothing below is changed after a result; what turns out to be wrong is corrected by a dated note at the end.

## Question

At which moment should Stellune say that the Sun rises and sets at a place, and how exactly can that be known at all?

**What is built by the answer.** Which horizon the card, the tape of time and the picture take. Nothing of this goes into master by this study.

## What the program does now (read in the code of 70da3e85)

| Where | Horizon | Code |
|---|---|---|
| CARD, the times on the card | that of a smooth ball at sea level, seen from the height of the place above the sea | `finder.ts` passage, `place.ts` placeColumn, `refraction.ts` horizonApparent |
| TAPE, the golden marks | the Sun's centre at −50′, at every height | `daylight.ts` HEIGHTS |
| PICTURE, with a landscape | 0°, with the refraction of the place | `frame.ts` placeDisc |

The height of a town above the sea is not the height of the eye over the land around it. In Quito the land around is as high as the town.

## Hypotheses

- **H1.** In towns CARD is too early in the morning and too late in the evening, the more so the higher the town.
- **H2.** A level horizon at the eye's height over the ground (LEVEL: 1.7 m, −0.038°) is nearer to the real skyline of towns.
- **H3.** On summits it is the other way round: there CARD is nearer.
- **H4.** The three places of the program contradict each other by more than a minute in most towns higher than 200 m.
- **H5.** What is left after the right horizon is weather, and no formula for refraction takes it away.

## Sources that are not ours

| Source | What it gives | Used for |
|---|---|---|
| [JPL Horizons](https://ssd.jpl.nasa.gov/horizons/manual.html), R_T_S_ONLY | rise and set for a level horizon (GEO) and for the "true visual horizon" of a smooth Earth (TVH) | that our times are computed rightly for a given horizon |
| [Sampson, Lozowski, Peterson, Hube 2003](https://iopscience.iop.org/article/10.1086/378214) | Edmonton, 234 sunrises and 124 sunsets timed to ± 2 s from 687 to 728 m above the sea; the horizon by theodolite between −0.246° and +0.326°; refraction of the upper limb 0.669°, scatter 0.175° | the skyline found from heights; the scatter that stays |
| Schaefer & Liller 1990, as told by Sampson et al. | sea horizons at various places: refraction 0.563°, scatter 0.16° | the scatter that stays |
| [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (open data on AWS) | heights of the whole Earth | the real skyline of each place |
| [Natural Earth](https://www.naturalearthdata.com/) (public domain) | towns of the world | a list that nobody chose by hand |

Not used: the dissertation of Wilson (2018) with 765 timings and the note of USNO on 250 sunsets from Mount Wilson (both hosts refuse programs, 403), minute data of NOAA (robots.txt forbids them),
GeoNames (the same). Minute data of sunlight would not decide this anyway: through some 38 air masses the last of the direct light is under what a pyrheliometer tells from zero.

## Places and dates

- Towns of Natural Earth between 72° S and 72° N in an order made by a hash of their number, taken until there are 50 in each class of height above the sea:
  0–50, 50–200, 200–500, 500–1500, over 1500 m. Classes are by the height at the town's own point. Towns under the sea are left out: the heights do not tell dry land there from sea floor.
- Twelve summits and observatories, chosen by hand, told apart from the towns.
- 20 March, 21 June, 23 September and 21 December 2026, the rise before and the set after the local noon.

## The real skyline (LAND)

Along the azimuth of the Sun, in steps of 0.5°, from 300 m to 400 km: the highest of (H − eye)/d − d(1 − k)/2R with k = 1/7. Eye 1.7 m over the ground; on a summit the highest point within 300 m is taken for the ground.
Houses and trees are in these heights only in part, and nothing nearer than 300 m is. The sunrise is when the upper limb, with the refraction of the place, comes over it.

## Gates and ends

| | Gate | Otherwise |
|---|---|---|
| G1 | CARD against TVH, and 0° against GEO, twelve places and two dates: median of the differences within 1 min, the largest within 2 min up to latitude 60° | our computation is wrong in itself, and that is looked at first |
| G2 | the skyline of Edmonton from 704 m, over the azimuths at which the Sun rises and sets there, stays within −0.40° to +0.45° | the heights do not tell a skyline, and D1 and D2 are not decided |
| D1 | in each class over 50 m LEVEL is nearer to LAND than CARD (median of the error's size over places), and the interval of 95 % of the paired difference, drawn by places, leaves out zero | the card keeps its horizon |
| D2 | on summits the same comparison | tells whether a horizon at sea level has to stay for some places |
| D3 | share of events where CARD and TAPE differ by more than a minute, by class | told, no gate |

**Ends.** *The card's horizon is wrong for towns*: G1, G2 and D1 hold. *It is not shown*: one of them does not, and it is named. Merging or changing anything is the user's.

**What stays.** The scatter of 0.16 to 0.175° is turned into minutes by how fast the Sun climbs at each event. This is how exactly a sunrise can be foretold by any program without the day's weather near the ground.

**Near the poles.** First day on which the upper limb comes over the horizon after the polar night, by CARD, by −50′ and by LEVEL, in five places. Told, no gate.

## Seen before this was written

Horizons for Quito and Kyiv on 20 March 2026: at 2850 m the Sun rises at 11:12 UTC with TVH and at 11:18 with GEO; in Kyiv at 03:59 and 04:02. The numbers of Sampson et al. in the table above.

## Left out

How a sunrise looks: colour, brightness, the white disc. The atmosphere of version 1 is closed and the law of the display is deferred, both by the user's decision.

## Budget and stop

One run of a few minutes in CI, three at most if the program has a fault. After it the study is closed by its report.

## Notes after the first result (2 January 2027, run 53332504542)

The first try, run 53332371493, ended on a fault of syntax before anything was computed.

- **The skylines of low towns came out too high.** Their median is 0.9° at 0–50 m. From an eye at 1.7 m a bump of 4 m at 300 m stands at 0.8°, and the heights are not better than that, houses in them included. So "minutes off the
  land" in the first report is not to be quoted for towns on flat land. G2 could not show this: in Edmonton the eye was on a roof.
- **This leans towards D1.** Whatever lifts the skyline makes CARD look worse. So D1 is put to a harder test, written here before it is computed (`near.mts`): the same places and dates with nothing counted nearer than 1, 2 and 5 km,
  and with the eye at 10 m from 2 km on. **D1 stands only if in each of these four LEVEL is nearer than CARD in every class over 50 m, with the 95 % interval of the paired difference over zero.** Otherwise the end of the first
  report is withdrawn.
- Told with it: the share of events where the land's skyline is nearer to the card's horizon than to the level one. This counts directly how often the card's rule is the better one, and no mean can hide it.
