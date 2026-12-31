# Is what the eye sees by day also seen in the picture?

The card says of Venus by day "Possible by day, if you know where" (`src/app/objects/sight.ts`). Is Venus then in the
picture as well? This is the first, short run: Venus alone, by day. It changes nothing in the renderer.

Written on 2026-12-31, **before the first run**. The rules below are not moved afterwards.

## The rule

One law of the eye on both sides, the one the card uses: Crumey (2014), eq. 34, with a dark-sky limit of V 6.5.

- **Sky**: the light of Venus after the air, lux, from the target of the points, against the sky behind it, cd/m², from
  the scene.
- **Screen**: the light that Venus adds to the pixels, lux at the eye of the reader, against the luminance of the sky as
  the screen shows it. White is 200 cd/m². The reader sits where the app puts them (`REFERENCE_PIXEL`: a pixel is 1.28′).
- **Seen** is a margin of at least 0.5 magnitudes over the threshold: what the card itself asks for by day.

Venus on the screen is taken for a point, and no lamp shines on the glass. Both favour the picture: a "not seen" stands
all the more. White of 80 and 400 cd/m² is told beside it and decides nothing.

The dither is averaged over many frames. The error is that of the mean over the frames; a patch of empty sky is measured in the
same way.

## The scenes

Venus on 2026-12-17 at 09:00 UTC, from Kyiv (a low Sun) and from the equator at 30° E (a high one). A window 1080 pixels
high; fields of 70° (the one the app opens with), 30°, 10° and 3°.

## Expected, by hand

At 70° about 2.8 magnitudes **under** the threshold; seen from a field of about 18° on.

## What the outcome decides

| Outcome | Then |
|---|---|
| Seen in the picture at 70° in either scene | The estimate was wrong. The study stops |
| Not seen by the sky's own rule in a scene | That scene says nothing |
| Seen in the sky, not at 70° in the picture | Confirmed for Venus. Whether to go on to the other bodies is the user's decision |
| The empty patch is off by more than 4 of its errors, or Venus is not seen at 3° | The measurement is at fault, no verdict |

    node --experimental-strip-types lab/daylight-visibility/run.mts [kyiv|equator]

## Result of the first run

2026-12-31, commit `5d82b458`, [run 53019462742](https://github.com/volynetstyle/stellune/actions/runs/53019462742),
SwiftShader. Margins over the threshold, magnitudes; seen from 0.5 on. White 200 cd/m².

| Scene | In the sky | 70° | 30° | 10° | 3° |
|---|---|---|---|---|---|
| Kyiv, Sun at 15°, sky 4440 cd/m² | 0.67 | −4.32 (at most −3.30) | −1.42 | 1.04 | 3.44 |
| Equator, Sun at 63°, sky 2870 cd/m² | 1.43 | −3.31 (at most −2.72) | −0.66 | 1.74 | 4.01 |

"At most" adds two errors to the light. **Confirmed for Venus**: the eye sees it in both skies, and at 70° it is not in
the picture. White of 80 or 400 cd/m² changes no verdict. Between the fields that were computed the margin passes 0.5 at
about 13° (Kyiv) and 18° (equator), by interpolation.

At 70° the brightest pixel has 0.25 and 0.53 % more light than the sky, less than one step of 255. The light is all there;
it is spread over a profile of 1.6 pixels, and a pixel is 4.5′ of the sky. The empty patch was within 2.2 of its errors, and
Venus was seen at 3°.

Not covered: twilight, other bodies, real screens and readers, light in the room.

# The second and last run: into the twilight

Written on 2026-12-31, **before the run**. By day the picture is known; people look for planets in the twilight. Venus, Jupiter,
Sirius and Vega with the Sun at +10, +5, 0, −3, −6 and −9°, each 45° or more above the horizon, without the Moon; fields of
70, 30, 10 and 3°. The script is `twilight.mts`.

The rule is that of the first run, with these additions:

- **Seen** follows the card on either side: a margin of 0.5 magnitudes over a sky brighter than 100 cd/m², and of −0.3 under a
  darker one (`verdict` in `src/app/objects/sight.ts`). The screen is held to the same number as the sky of its scene.
- The light of a body is summed within 8 pixels in the target of the points, so that other stars do not count.
- The empty patch is, of four places beside the body, the one with the least light of stars. It fails if it is off by more than
  4 of its errors **and** by more than 5 % of the light of the body.
- The sky behind the body must be the same at 70° and at 30° within 5 %, or the sky was not ready.
- A body seen in the sky must be in the picture at 3°.
- A failed control takes the verdict from its own scene and from no other.

Expected, by hand, at 70°: Venus is in the picture from a Sun at about 0 to −2° on, Jupiter and Sirius from about −3°, Vega from
about −6°. So Vega at −3° should be the clearest loss.

| Outcome, with the Sun at −3, −6 and −9° | Then |
|---|---|
| Every body that is seen in the sky is in the picture at 70° | The loss belongs to the day: a hint on the card would do, the display stays |
| One or more are not | The loss reaches the twilight: whether the display of points changes is a question for the user, with this table |

Scenes at +10, +5 and 0° are told beside it. Either way the study ends here.

    node --experimental-strip-types lab/daylight-visibility/twilight.mts venus|jupiter|sirius|vega bright|dark

## Result of the second run

2026-12-31, commit `cfb6523c`, [run 53020667861](https://github.com/volynetstyle/stellune/actions/runs/53020667861),
SwiftShader, 96 views. No control failed. Margins at **70°**, sky → screen, magnitudes; white 200 cd/m². Seen from 0.5 on at a
sky over 100 cd/m² (Sun at 0° and above) and from −0.3 on under a darker one.

| Sun | Venus | Jupiter | Sirius | Vega |
|---|---|---|---|---|
| +10° | 1.87 → −2.25 **lost** | 0.03 → −4.11 | −0.82 → −19 | −2.13 → −4.61 |
| +5° | 2.20 → −1.58 **lost** | 0.42 → −4.82 | −0.46 → −5.49 | −1.71 → −5.87 |
| 0° | 3.38 → −0.04 **lost** | 1.63 → −1.73 **lost** | 0.81 → −2.53 **lost** | −0.51 → −4.13 |
| −3° | 5.07 → 2.07 | 3.39 → 0.54 | 2.66 → −0.19 | 1.26 → −1.61 **lost** |
| −6° | 7.50 → 5.11 | 5.87 → 3.98 | 5.14 → 3.29 | 3.82 → 1.95 |
| −9° | 9.46 → 7.35 | 7.00 → 7.01 | 6.37 → 6.44 | 4.93 → 5.23 |

Lost: seen in the sky, not in the picture. Without the word and under the limit in the sky: seen in neither. Values
under −4 on the screen are noise about no light at all.

**By the rule above the loss reaches the twilight**: Vega with the Sun at −3°. Every one of the other eleven deciding scenes is
seen, Sirius at −3° by 0.1 magnitudes only (with a white of 80 cd/m² it is lost). From −6° on nothing is lost.

- At 30° Venus at +10 and +5° (the latter by 0.01), Jupiter at 0° and Sirius at 0° are still lost; Venus at 0° and Vega at −3°
  are seen. At 10° nothing is lost.
- The other way round, a narrow field shows what the eye does not see: at 3° all four at every height of the Sun. That is a
  telescope's view and no fault.
- The new Moon stood up to 10° above the horizon with the Sun at 0° and above for Jupiter, Sirius and Vega, against the plan
  ("without the Moon"). It had set in every deciding scene.
- The light of Sirius and Vega differs by some per cent between the fields: scintillation, at another moment in each.

The study ends here. Open, for the user: whether points on a bright sky are shown otherwise in wide fields.
