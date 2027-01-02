# Satellites

The International Space Station: where it is, how much of the Sun shines on it, when it passes, and how bright it may be. The first
three are computed and held to references. The last is an estimate, and is called one wherever it is shown.

## Its way

NASA's flight dynamics (Johnson Space Center, TOPO) publishes the trajectory some three times a week, in the public domain: a CCSDS
Orbit Ephemeris Message with the state every 240 s for 15 days, EME2000, UTC, with the burns that are planned. This is the
trajectory that the station is flown by, so no orbital elements and no SGP4 stand between it and the sky.

| Step | Where | What it must keep |
| --- | --- | --- |
| Reading | [tools/orbits/oem.ts](../tools/orbits/oem.ts) | A file is taken whole or refused: object, centre, frame, time scale, the span its head promises, and that gravity leads from each state to the next within 100 m |
| Cutting | the same | A piece ends where an engine is lit and where it is cut off; the states are 2 s apart in a burn |
| Between the states | [src/astro/orbit.ts](../src/astro/orbit.ts) | The polynomial through the nearest four states with their velocities, in Float64: 7.5 mm (`satellite.state`). It never crosses the end of a piece |
| To the sky | [src/astro/satellite.ts](../src/astro/satellite.ts) | EME2000 → GCRS → the Earth of the instant → the horizon, with light time (`satellite.place`, `satellite.direction`) |
| The Sun on it | [src/physics/eclipse.ts](../src/physics/eclipse.ts) | The limb of the WGS84 Earth as it is seen from there, not from infinity (`satellite.sunlight`) |
| Passes | [src/astro/passes.ts](../src/astro/passes.ts) | No pass that lasts a second is missed (`satellite.pass`) |

The numbers and what they are judged by are in [the contract](semantics.ts). Four things were found on the way:

- **Five files of 768 jump.** They begin with the way by an earlier measurement and go over to a new one after minutes or hours,
  by 1 to 77 km. Such a file is taken from the new measurement on. A polynomial across the jump would have been wrong by kilometres.
- **Four files end days before their heads say**, and one is empty. They are refused, and the publication before them holds.
- **The rotation between EME2000 and the GCRS** is 0.023″ seen from the centre of the Earth. From the ground it is up to 0.4″ for a
  station 420 km away, so it is done.
- **UT1 matters here.** 0.12 s of UT1 − UTC (the end of 2026) turn the site by 57 m, which is up to 28″ for the station overhead and 1.8″
  for a star. The app has DUT1 as a setting, 0 by default. Against the age of the forecast below it is small.

## How a forecast ages

Each publication against every later one, at the instant where the later one begins: 763 files from January 2021 to December
2026 (`node --experimental-strip-types tools/orbits/aging.mts`). The later one is the nearest to a measurement that is
published, and errs as well, so this is the spread of NASA's own word and not the distance from the true place. Almost all of it
lies along the way: the station comes early or late. Free flight, without a burn in any of the plans between the two:

| Age | Median age, h | Pairs | Along the way, km: median | 95 % | worst | In time, s: median | 95 % | To the side, 95 %, km | In height, 95 %, km |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 6 h | 8.8 | 7 | 3.5 | 11 | 14 | 0.45 | 1.5 | 0.03 | 0.08 |
| 24 h | 31 | 130 | 2.5 | 13 | 101 | 0.33 | 1.7 | 0.07 | 0.11 |
| 2 days | 42 | 286 | 2.5 | 11 | 107 | 0.33 | 1.4 | 0.07 | 0.11 |
| 3 days | 67 | 213 | 6.0 | 37 | 250 | 0.78 | 4.9 | 0.07 | 0.21 |
| 5 days | 114 | 271 | 15 | 94 | 487 | 2.0 | 12 | 0.10 | 0.59 |
| 7 days | 162 | 333 | 31 | 166 | 957 | 4.0 | 22 | 0.15 | 2.3 |
| 10 days | 235 | 145 | 74 | 440 | 993 | 9.7 | 57 | 0.32 | 14 |
| 14 days | 329 | 243 | 126 | 878 | 2171 | 16 | 115 | 0.57 | 56 |

With a burn in between, by the plan of either:

| Age | Median age, h | Pairs | Along the way, km: median | 95 % | worst | In time, s: median | 95 % | To the side, 95 %, km | In height, 95 %, km |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 24 h | 30 | 10 | 3.4 | 127 | 225 | 0.45 | 17 | 0.12 | 1.1 |
| 2 days | 42 | 34 | 5.5 | 41 | 225 | 0.71 | 5.4 | 0.06 | 0.70 |
| 3 days | 68 | 30 | 7.5 | 30 | 36 | 0.98 | 3.9 | 0.08 | 0.24 |
| 5 days | 113 | 58 | 24 | 154 | 374 | 3.2 | 20 | 0.19 | 2.5 |
| 7 days | 161 | 130 | 42 | 455 | 920 | 5.4 | 59 | 0.26 | 17 |
| 10 days | 236 | 83 | 81 | 517 | 954 | 11 | 67 | 0.34 | 20 |
| 14 days | 329 | 297 | 197 | 1139 | 2693 | 26 | 149 | 0.79 | 96 |

There are only seven pairs for the first hours, because NASA seldom publishes twice in a day. The worst of the first two days,
100 km, are of ways that turned out otherwise than any plan had it.


What this means for a picture: a publication is replaced after three days on average, and by then the station is typically 0.3 to 0.8 s
early or late. That is 2.5 to 6 km along its way, and a third of a degree to nearly one degree when it is overhead. The way itself, as a line
among the stars, holds to some hundred metres. A week ahead one pass in twenty is off by more than 20 s, with a burn in between by a minute;
two weeks ahead by two minutes and more.

A state carries the time at which it was published (`published`), so whoever shows it can say how old the forecast is.

## The archive

NASA's store has every publication since January 2021, but sends no header that lets a browser read it, and a file is 0.7 MB of text for 15
days. `pnpm data:orbits --store <directory>` makes one way out of all of them: at any time the publication holds that began last
before it. It is kept in weeks of 142 kB (7.4 MB a year, 46 MB since 2021), the numbers of NASA bit for bit, each file named by its
digest, with a manifest that is written last and a list of the publications it was made from. A week that the newest publication begins
after is closed and is not touched again.

[The workflow](../.github/workflows/orbits.yml) does this every day and keeps the result on the branch `data/orbits`, as one commit without history.
The app reads it from there, as GitHub serves the branch: the manifest and the two or three weeks around the time shown
([src/services/orbits.ts](../src/services/orbits.ts)), each held to its digest: 19 kB and 142 kB for a day. Nothing is asked of it that the file of the days around now has, and
nothing for times that it cannot have.
The only stretch since 2021 that is not known is from 6 to 12 August 2022,
when NASA published nothing for three weeks.

## Whether it is there, where it is, and whether it is chosen

Three questions, and none may answer another ([overhead.ts](../src/app/objects/overhead.ts), [station.ts](../src/app/objects/station.ts)):

| Question | What answers it |
| --- | --- |
| Is it in the world? | Whether its way was published for the time shown |
| Is it worked out? | The time, the place, and whether it can be over the horizon |
| Are its card, its path and its passes shown? | Whether a reader has chosen it |

So who saw it on an evening of 2024 and sets that evening sees it again, without a search. Once all has come, the sky of a time and a place is the
same whatever was done before: `tests/overhead.test.ts` goes to three times by six ways, and `pnpm check:station` compares the
place of the station unasked, chosen, let go again, and from the other source. Where the site's file and the archive both have a time, the
site's is taken, from whichever side the time has come.

| The time shown | What is done |
| --- | --- |
| Around now | The file that came with the site |
| Any other since 2021, or to the end of the forecast | The week around it from the archive, once the time has stood in one stretch of four hours for 0.3 s, and the next week before it is needed |
| Turned by a hand, or running fast | Nothing is fetched on the way |
| Before 2021, or after the forecast | Nobody is asked, and there is no station |

## The days around now

Every visitor gets its way from six hours before the day's file was made to three
days after it: about 14 kB, from the site itself ([src/astro/nearWay.ts](../src/astro/nearWay.ts)). An index of when it may be up was considered and is not
needed: for a day it would be larger (5.6 kB) than the way itself (4.7 kB).

The nodes are rounded to a metre and a millimetre a second. At the nodes that is 0.9 m. Between them it was up to **5.3 km** in the week of 20 May 2024:
a burn ends, the next node comes 0.9 s later, and the polynomial through the two makes the most of their rounding. So nodes
closer than a minute are left out, and a piece that is still found more than 5 m off is kept to the last bit.
[The builder](../tools/orbits/near.ts) measures that on each file, against NASA's own way, and writes none that fails. It looks at every node of NASA's
and at five times between each two. So 5 m is the most that is found there, and not a proven bound for every moment between. The forecast itself
is 2.5 km off after two days.

| What is promised | How it is kept |
| --- | --- |
| The first picture waits for nothing | The file is asked for when the sky is there, at low priority |
| No station is placed while it cannot be seen | [overhead.ts](../src/app/objects/overhead.ts) finds beforehand between which times it is up, and hands its way to the sky only then. It is up 4 % of the time at 50° of latitude |
| Nothing is done in a frame meanwhile | One comparison of the time with the end of what was found, and nothing on the heap (`tests/overhead.test.ts`) |
| Turning the view changes nothing | The times follow from the place, the clock and the file alone |
| A file that is too old is not used | After its last state the archive is asked |
| A file that is missing harms nothing | The archive is asked; the file is tried again after 1, 4 and 15 minutes, and then every six hours |
| A search that is late or has failed hides nothing | Until it is known when the station is up it is placed in every frame, over the horizon or under it |
| Who chooses the station does not load the same again | Its card reads the file that is there, and the archive only for what goes beyond it |

[The workflow](../.github/workflows/orbits.yml) makes the file each morning and puts it into the site that readers have: nothing is built, and
nothing goes out that has not passed. Cloudflare Pages takes a folder as a whole, so each release keeps its folder (artifact `site`). Which one
is live is asked of Cloudflare, and the folder comes from the release of that very commit: a release that was never deployed is not
taken, and one that was taken back does not return. Releases and this wait for each other, so that neither goes out over a newer one. If
that fails, the last file holds for two days more, and then the archive takes its place.

## On screen

The station is found as any object is (search, `?look=ISS`). Its card lists the passes of the next five
days that are seen: over 10°, in sunlight, with the Sun lower than −6°
([src/app/objects/stationPass.ts](../src/app/objects/stationPass.ts)). With the button at the top left of the card its path is drawn over the sky, whole in sunlight and broken in the
shadow of the Earth, with a dot for every minute. The card says how far the times may be off, from the age of the forecast and the table above.

Overhead it goes a degree in a second, and it asks for frames only where that is seen: in the picture, in sunlight, and bright enough for it.
Where its step from one frame at rest to the next is less than a pixel, as in a wide view, 30 frames a second are enough. Its name goes with it on a canvas of its own
and finds room among the others, which stay as they are. The rule is not the station's but that of whatever goes its own way
([architecture](architecture.md#who-may-wake-the-picture)).

## Brightness: an estimate

The user of the picture is owed a point of light that is not absurd, and the truth about it. So there is a brightness
([src/physics/stationLight.ts](../src/physics/stationLight.ts)), and it has no entry in [the contract](semantics.ts): nothing holds it to a tolerance.

It comes from six passes of 2024 and 2026 that were measured on pictures of ESO's all-sky camera ALPACA at Paranal, against the stars
beside the trail (branch `lab/iss-light`, `lab/iss-light/PARANAL.md`). By the letter of its gates that trial was not passed: the clock of the camera was off by up
to 2.6 s. Reduced to 1000 km and outside the air, at the phase angle φ in degrees:

`V = −0.67 + 0.0153 (φ − 90) + 5 log₁₀(d / 1000 km)`

The slope is common to the six, by least squares. Their own levels at 90° are −1.20, −1.09, −0.86, −0.33, −0.28 and −0.25: a mean of −0.67 and
a deviation of 0.43 mag. The card says ± 1 mag, about two deviations; six passes cannot give a better interval. What else holds:

- Phases from 25° to 130° were measured. Outside them the nearest stands in.
- Near the shadow it fades sooner than the edge of the solid Earth says: by 0.35 mag when the Sun's centre is three of its radii above the
  limb, 1.3 at two, 2.6 at one and 3.5 on the limb. From there to the full shadow nothing was measured, and it is drawn to go out evenly.
- A flash to −3.3 was seen for three seconds on 8 December 2026. Flashes are not foreseen.
- Nothing tells how the panels will stand in a pass to come. More passes would narrow the spread only if it has a reason that can be known.

## What is left out

- **Air at the limb.** It bends sunlight into the shadow and reddens it: the station fades for some seconds longer than the edge of the solid
  Earth says. The same is left out of `moon.eclipseShadow`.
- **Refraction** of what is seen. `satellite.direction` is airless, as for every body; the sky applies its own.
- **A law of its brightness.** What stands in for it is the estimate above. Of what was published, Caddy et al.
  (2026, [arXiv:2609.07057](https://arxiv.org/abs/2609.07057)) give medians of −1.10 mag by day, 6.41 in twilight and 12.02 at night, not reduced to
  one distance, and their 0.03 ± 0.80 mag between model and measurement is for 147 observations of the station in moonlight, in the shadow of the
  Earth. It does not say how well a pass in sunlight is modelled.
- **Shape and colour.** The station is a point here, the one that NASA follows. It is 109 m long: up to 54″ overhead, so it does not twinkle.
  Its light is given the colour of sunlight.
- **Transits.** Before the Moon it is hidden, as if it were behind, and before the Sun it is no dark spot.
- **Other satellites.** NASA publishes this for the station alone; others would need elements and SGP4.
