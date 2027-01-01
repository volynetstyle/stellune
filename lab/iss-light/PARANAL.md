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

ALPACA stands still and looks at the zenith through a fisheye of 180°; a detector of 8750 × 8750 pixels, 16 bits, a filter for 400 to 700 nm.
In 120 s a star makes a trail of some 20 pixels, and the station one of thousands. What the two have in common is the count per second:
of a star the sum of its trail over 120 s; of the station the sum across its trail, per pixel of its length, times the pixels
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
