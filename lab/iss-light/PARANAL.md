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
