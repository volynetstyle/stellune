# The station on the pictures of ESO's all-sky cameras

Written on 2 January 2027, before any magnitude was worked out. The idea to look in ESO's archive is from the review of that day.

## Question

Can the brightness of the space station be measured on the pictures that ALPACA takes of the whole sky over Paranal, against the stars of
the same picture, well enough that Stellune may tell it for a pass?

What hangs on it: with a law and its scatter, the card of a pass may show a median with the intervals of 68 % and 95 %, as agreed
in [OBSERVING.md](OBSERVING.md). Without one it goes on saying nothing of the brightness.

## What there is

| Camera | Years in the archive | Exposure | The station's way in NASA's files |
|---|---|---|---|
| APICAM | March 2018 – June 2020 | 120 s | none: they begin in September 2020, ours in January 2021 |
| ALPACA | since 2023 | 120 s, one every 2 to 2.5 min | yes |
| MASCOT | since before 2021 | 8 to 90 s | yes |

So it is ALPACA and not APICAM. `paranal.mts` worked out the passes of 2023–2026 over Paranal and looked them up in the list of pictures:
160 passes have the sunlit station in an open shutter for 20 s or more, 20° or more high under a dark sky, in 258 pictures. 91 of them
(151 pictures) are without the Moon. Phases go from 20° to 150°.

ALPACA looks at the zenith through a fisheye of 180° (that it stands still, as was written here first, is wrong: see below); a detector of 8750 × 8750 pixels, 16 bits, a filter for 400 to 700 nm.
The station makes a trail of thousands of pixels. What the two have in common is the count per second:
of a star its sum over 120 s; of the station the sum across its trail, per pixel of its length, times the pixels
that it goes in a second, which its way tells. The air and the lens are then the same for both, as the stars around it are measured at the same places.

Other sources that were named: the atlases of Odesa for 2016–2018 and 2019–2020 list every object by its number, and 25544 is
not among them. SDLCD, DLR, ATUS, ZTF and DECam were not looked at.

## Gates of the trial

Six pictures without the Moon, of 2024 and later: the brightest and the faintest by the line of 2005, small and large phases, with and without the shadow.

- **T1, the place.** The trail is where the way says: across it to 0.2°, and where it begins or ends with the shutter, to 0.5 s in time.
- **T2, not full.** Under 1 % of the trail has its highest pixel over 60 000 of 65 535.
- **T3, the stars.** Stars of V 2 to 6 over 20° that took no part in the fit scatter about it by 0.10 mag r.m.s. at most, and
  the difference has no slope with V of more than 0.02 mag per mag.
- **T4, the sum.** The station's magnitude changes by 0.05 mag at most when the sums are taken half as wide again.
- **T5, another camera.** Where MASCOT had its shutter open in the same pass, both agree to 0.20 mag in the mean.

The trial passes when T1 to T4 hold on five pictures of six and T5 on every pass that can be compared. It ends as DEFERRED when T2 or T3
fails on three. A gate is not changed after a result.

**Budget.** Six pictures of ALPACA and those of MASCOT, at most six runs in CI. The other 145 pictures, some 15 GB, are not
fetched before the user has decided on them.

## What the numbers will not be

- V of the eye and of the stars is not the light of the filter. The difference is taken out with the colour of the stars, for a station
  of the Sun's colour; its own colour is not known. What 0.3 mag in B − V would change is told with the result.
- The law is for a pass at night, with the light of the Earth in it, as the corrections of the README say.

## Data

Based on data obtained from the ESO Science Archive Facility, programmes 60.A-9300(B) (ALPACA) and 60.A-9300(A) (MASCOT), CC BY 4.0.
ESO documents fetching by program and asks for no more than five files at a time; here it is three.

## After the first two pictures (run 53210866115)

15 July and 5 May 2024. The station is there on both, its trail is measured from end to end, and at most a tenth of the detector's range is used.
Three things are changed before the other four pictures are looked at. The gates stay.

- **The lens.** Round about an axis it leaves 1.1 px r.m.s. to the stars, far more than the places of their trails are uncertain by, and the
  station's trail goes from 6 to 10 px on one side of its line to the other within a minute, as no orbit does. What is left is now fitted
  by polynomials of the place on the detector, up to the fifth degree, by the stars alone.
- **The stars that take part.** 3 and 10 of some 220 are off by more than 0.3 mag, and make the r.m.s. fail T3 (0.35 and 0.17). The lasers of the
  telescope cross the first picture, and domes stand before the sky up to 20°. So a star is now taken only when sums half as wide again
  add to it what they add to the others, within 0.06 mag. This looks at the picture alone, not at how far the star is off. T3 counts with this
  rule on the four pictures that had no part in it.
- **The clock.** The second trail begins 2.3 s before the picture's clock says: T1 fails there in time. It is to be found out whether that is the
  clock or the way. For the magnitude 2.3 s is nothing (half a degree of phase), for the edge of the shadow it is not.

The second picture also shows the station fade long before the Earth's limb reaches the Sun: 0.6 mag when the limb is still 2.8 radii of the Sun
away. That is the air at the limb, which `observeSatellite` says it leaves out. Where the law of the whole Sun is made, the limb has to be farther than that.

## After all six (run 53211373870)

On the four pictures that had no part in the rules the stars are off by 0.071 to 0.090 mag r.m.s. and have a slope of 0.012 mag per mag at most: T3
holds there. T2 holds on all six; the highest pixel is at 23 573. Two things are put right now, and the sums are made again.

- **The camera follows the stars.** I had written that it stands still, and that was wrong. The trail lay askew to its line by ± 7 px, on all six, which is
  what the sky turns by in 120 s (0.25° to either side of the middle). Stars are points then, and the station is placed among them.
- **Doubles.** The catalogue tells some of them both whole and in parts (89 Aquarii came out 1 mag too bright by it). A star with a companion
  is now left out instead of being added up.

MASCOT is measured by the same program for T5. It has 3 px to a degree, so a star in it is a pixel or two with its neighbours in the sum.

## The six pictures, measured again (run 53211978645)

| Picture (UTC) | Across the line | Clock | Highest pixel | Stars, r.m.s. | Slope with V | Sums half as wide again |
|---|---|---|---|---|---|---|
| 2024-07-15 10:00:01 | 0.02° | +0.65, +0.52 s | 5 618 | 0.048 | 0.003 | 0.023, one second 0.058 |
| 2024-05-05 23:42:37 | 0.03° | **−2.02 s** | 3 134 | **0.120** | 0.010 | 0.013, one second 0.130 |
| 2024-06-08 10:13:21 | 0.01° | **−2.65, −2.14 s** | 13 141 | 0.059 | −0.006 | 0.022; nine seconds 0.053 to 0.061, and two after the shutter |
| 2024-08-08 10:07:27 | 0.01° | −0.01 s | 7 512 | 0.044 | −0.002 | 0.017, at most 0.025 |
| 2026-10-30 00:11:52 | 0.01° | +0.36, +0.37 s | 21 577 | 0.066 | −0.003 | 0.021; three seconds 0.054 to 0.103 |
| 2026-12-08 08:25:59 | 0.01° | +0.13, +0.19 s | 12 670 | 0.051 | 0.009 | 0.018, at most 0.047 |

The clock is how much later than the picture says the trail begins and ends. The stars are those that took no part in the fit.

- **T1** holds for the place on all six. In time it holds on three, fails on May and June by 2 s, and on July by 0.15 s. Both ends of a
  trail agree to 0.5 s, so it is one shift for a picture. It may be the camera's clock or NASA's forecast, which was 15 to 59 h old. Everything here is told by
  the place on the trail and not by the clock, so the shift changes no magnitude; it only says when.
- **T2** holds on six: a third of the range is used at most.
- **T3** holds on five. In May the stars under 27° are too faint by up to 0.9 mag in some places: haze, low down. The station was 23° to 39° up.
- **T4**, as it was written, holds on two, August and December: on the others between 1 and 11 seconds of 120 go over 0.05 mag. Those far over it are where
  something else is beside the trail or the shutter was shut, and the rule for the stars finds them; the others are at 0.06 mag at most.

By the letter, then, T1 to T4 hold together on two pictures of six, August and December, and not on five as the trial asked for. I do not change the gates.
What failed is the time, where the gate took the clock for exact, and single seconds, which the rule for the stars had been made to drop. The user decides
whether the measurement is good enough to go on with.

## MASCOT (run 53212721933), and the light beside the sums

Four of its six pictures were found among the stars at once, to 0.15 px. Two things came out of it.

- **The clock is the camera's.** In the pass of May, where ALPACA's trail lies 2.0 s early, MASCOT's closes 0.25 s from its own clock. NASA's forecast was right.
  MASCOT's shutter is off by 0.4 to 1.7 s as well, by another amount on each picture.
- **It has the station brighter than ALPACA**, by 0.1 to 0.25 mag. Part of that is the way of summing: a circle about a star loses more of its light than two lines
  beside a trail do, and MASCOT's star is as wide as its circle. That is now measured on the stars of each picture and taken out for both cameras, and the sums
  half as wide again show whether it was done right.

## The result (run 53213322407, the sixth and last of the trial)

With the light beside the sums taken in, the station is 0.020 to 0.032 mag fainter on ALPACA and 0.08 to 0.12 mag on MASCOT. Sums half as wide again now change it by
0.013 mag at most in the median of a picture of ALPACA, where it was 0.023, and by 0.05 mag on MASCOT, where it was 0.32.

**T5.** MASCOT less ALPACA, at the same places of the pass:

| Pass | Places compared | Difference |
|---|---|---|
| May 2024 | 6, phase 115° to 122° | −0.18 mag |
| June 2024 | 4, phase 47° to 49° and 107° to 108° | −0.13 mag (−0.21 in the first two, −0.04 in the others) |
| October 2026 | 3, phase 62° to 72° | −0.07 mag |

T5 holds on all three that can be compared. On the picture of July the lasers keep the program from finding MASCOT's stars, on the first of October it does not find the trail;
for August and December MASCOT has no picture at the same time in the whole Sun. MASCOT is always the brighter one. It has no filter, and its zero point goes by 0.3 to 0.45 mag with a
magnitude of colour, so the colour of the station, which is taken to be the Sun's, could make the difference. That was not looked into.

**The trial** has not passed by its letter: T1 fails in time on three pictures, and T4 on five by single seconds (0.06 to 0.15 mag; the trail's end in June).
Nor has it failed by its letter: T2 holds on six and T3 on five. What is behind both misses is known: the clock of the camera, which nothing here rests on, and seconds with
something beside the trail. If this goes on, the gates for the next pictures have to say that beforehand, and the decision is the user's.

What one second of ALPACA is worth: 0.01 mag by itself, some 0.05 mag for the stars, 0.02 mag for the colour, and the 0.1 mag in which another camera differs.

### What the station does

V at 1000 km, in the whole Sun (the limb of the Earth more than 6 radii of the Sun away):

| Phase | May 2024 | June 2024 | July 2024 | August 2024 | October 2026 | December 2026 | Line of 2005 |
|---|---|---|---|---|---|---|---|
| 25°–30° | | | | −1.35 | | | −1.73 |
| 40°–45° | | −1.68 | | −0.91 | | | −1.62 |
| 55°–60° | | −1.52 | | −0.69 | | | −1.51 |
| 65°–70° | | −1.40 | | | −1.46 | | −1.46 |
| 80°–85° | | −1.20 | −0.80 | | −1.34 | | −1.34 |
| 90°–95° | | −1.08 | −0.37 | | −1.21 | | −1.26 |
| 100°–105° | −0.72 | −0.98 | 0.08 | | −1.05 | −0.22 | −1.19 |
| 105°–110° | −0.58 | −0.95 | 0.15 | | −0.98 | 0.12 | −1.16 |
| 115°–120° | −0.39 | | | | −0.84 | | −1.10 |
| 125°–130° | | | | | −0.51 | | −1.03 |

- Two passes lie within 0.25 mag of the line of 2005: June from 40° to 110° and October from 60° to 115°. The other four are fainter than it, by up to 1.3 mag. But
  for a flash none is brighter by more than 0.1 mag.
- Within a pass the light goes smoothly. Between passes it does not agree: the five at 105° to 110° have a mean of −0.45 mag and scatter by 0.55 mag, as the
  estimates of 2005 did by 0.50. The phase and the distance do not tell the brightness of a pass. How the station and its wings are turned was not looked at; it is the
  first thing to ask. The intervals have to carry it, and five passes are too few to say how wide they are.
- On 8 December it flashed for some three seconds to −3.3 as it was seen, 1.9 mag over what was before and after.

**At the edge of the shadow** the light begins to fall when the limb of the solid Earth is still 4 radii of the Sun away, on both pictures that show it: by 0.3 to 0.4 mag
at 3, by 1.2 to 1.4 at 2, by 2.3 to 2.9 at 1. At 0, when half of the Sun would be left without air, 3.1 to 3.9 mag are gone, and the station is seen
for some seconds more. That is the air at the limb, measured. `observeSatellite` has the shadow of the solid Earth alone.

