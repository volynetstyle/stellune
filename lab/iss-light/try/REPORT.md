# The brightness of the station on ALPACA’s pictures: what came out

**A try of the program on a few training passes that are parted at will. No number here answers anything.**

Made by [report.mts](../report.mts) in run [53216941054](https://github.com/volynetstyle/stellune/actions/runs/53216941054) at 733d6a65, by the rules of [PROTOCOL.md](../PROTOCOL.md). Nothing in it was written by hand.

## What was measured

1383 passes went over 20° at Paranal with the Sun under −6°, from 2023-01-01 to 2027-01-01. 6 of them are in this run, on 11 pictures of ALPACA and 8 of MASCOT. 7 and 2 came through the gates; 4 passes give 51 samples of 10 s in the whole Sun.

| Gate | Pictures of ALPACA left out |
|---|---|
| Q5: too few good seconds | 1 |
| Q3: stars | 3 |

All of them with their reasons: [excluded.csv](excluded.csv).

## The end: **Not enough**

fewer than two passes in a sample. Nothing was fitted.

## Recommendation

Do not take it into Stellune. The estimate on the card stays an estimate.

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
