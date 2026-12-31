# From the light of the sky to what a reader sees of it on a display

The field of the virtual camera is not the angle that the display takes up before the reader. At 70° a window of 1080 pixels
shows the sky 3.35 times smaller than it is, and the light of a point reaches the reader 3.35² times weaker: 2.63 of the 2.9 to
4.1 magnitudes that were lost in [daylight-visibility](../daylight-visibility/README.md). This study looks for one general law from
the light of the sky to the picture. It is no repair of Venus by day, and nothing in master changes.

Order: (1) numbers, this file; (2) independent scenes; (3) real observers. Each step waits for the user.

# Step 1: numbers

Written on 2026-12-31, **before the first run**. At most these two laws; none is added after a look at the result.

## Terms

- *s*: the angle of a pixel of the view over the angle under which the reader sees that pixel. Above 1 the sky is shrunk.
- *D*: magnitudes over the threshold of Crumey (2014), in the sky and on the display. *c*: the card's bound, 0.5 over 100 cd/m²,
  else −0.3. It is a bound of seeing and not a switch of the law.
- *f*: the angle in the view of the FWHM of the point profile, 1.6 pixels of the device. *d*: the diameter of a source.
- *w* = 2^−(d/f)²: how much a source is a point. It is the value at the limb of a Gaussian of the width of the profile, so the
  profile alone decides and no object has a rule.

## The laws

The gain is on the light of the source in the picture only. The light of the sky, the flux in the target of the points and the
exposure stay as they are.

| | Gain of a point | Of any source |
|---|---|---|
| H0 | 1, as now | 1 |
| H1, geometry | max(1, s²) | 1 + (gain − 1)·w |
| H2, geometry and adaptation | the least gain ≥ 1 with D on the display = D in the sky, where s > 1; none where s ≤ 1. Between, the target of D goes over a factor of 2 in s, linear in log s, from what H0 gives to D in the sky | the same |

H2 has the adapted eye on both sides, as the threshold depends on the light it is adapted to, and knows no height of the Sun.

## Bounds

Points of V −4.5 to 7 after the air, by 0.25; the recorded skies; fields from 120 to 1°, 1 % apart; three displays.

| Display | Height, CSS px | Pixels of the device to one | A CSS pixel is seen under | White, cd/m² |
|---|---|---|---|---|
| phone | 844 | 3 | 1.91′ (0.167 mm at 30 cm) | 400 |
| laptop | 982 | 2 | 1.31′ (0.191 mm at 50 cm) | 300 |
| monitor | 1440 | 1 | 1.23′ (0.233 mm at 65 cm) | 250 |

| | Requirement | Bound |
|---|---|---|
| A0 | The model of the display gives the margins of the 96 pictures | 0.3 mag where their own error is under 0.2 mag, and all verdicts there |
| A1 | Nothing lost: where s ≥ 2 and D in the sky ≥ c + 0.25, D on the display ≥ c | none |
| A2 | Nothing false: where s ≥ 1 and D in the sky < c − 0.25, D on the display < c | no more cases than with H0 |
| A3 | Zoom without jumps | D of a point moves by at most 0.15 mag for 1 % of the field |
| A4 | From point to disc | a source of 3 f and more keeps its surface brightness within 5 %; D moves by at most 0.15 mag for 1 % of its size |
| A5 | Narrow fields lose nothing | gain ≥ 1 everywhere, = 1 where s ≤ 1 |
| A6 | Every display | A1 to A5 on each of the three, the law knowing its geometry |
| A7 | Order | a brighter point is never shown dimmer |

Told beside, without a bound: the same when the law takes every pixel for 1.28′ (what the app knows today) and white for 200;
the largest gain; how wide the white core gets; light on the glass of 5 cd/m²; how far D on the display is from D in the sky.

## Expected, by hand

H1 cures the twilight, fails by day over about 1000 cd/m² (there the tone curve takes 1.1 to 1.5 mag more) and at night, where it
shows stars that the eye does not see. H2 passes A1 and A2 by its making, unless the display runs out of white; so for H2 these
two only test that the gain can be reached. Its real tests are A3, A4 and A7.

## What the outcome decides

| | |
|---|---|
| A0 fails | No verdict: the model is not the display |
| No law passes A1 to A7 | The study stops, the hint on the card stays |
| One passes | Step 2 may be proposed, on skies that are not in this file |

All of this compares models of seeing. Nobody has looked at a screen yet.

    node --experimental-strip-types lab/perceptual-equivalence/record.mts venus|jupiter|sirius|vega|night
    node --experimental-strip-types lab/perceptual-equivalence/laws.mts <folder of the records>

## Result of step 1

2026-12-31, commit `df5824a9`, [run 53025763999](https://github.com/volynetstyle/stellune/actions/runs/53025763999).
**No verdict, as A0 failed; and neither law met every other bound.** By the table above the study stops here.

**A0.** 76 of the 96 pictures had an error small enough to be compared. One is off by more than 0.3 mag: Venus at −9° and 3°, model
10.50, picture 10.90, ten magnitudes over the threshold. Two verdicts differ: Venus at +5° and 30° (model 0.54, picture 0.49 ±
0.02) and Sirius at +5° and 10° (0.55, 0.49 ± 0.04), both at the bound of 0.5 within the error of the picture. A requirement of
equal verdicts within that error was badly made by me. It is not taken back afterwards: a new gate needs a new run.

Lost and false are counted over points, fields and skies; the share is of the cases where each could happen.

| | H0, now | H1 | H2 |
|---|---|---|---|
| A1 lost, phone / laptop / monitor | 14595 (22 %) / 19646 (24 %) / 13341 (22 %) | 1848 / 2484 / 1920 (3 %), by day | **0 / 0 / 0** |
| A2 false | 4804 / 4866 / 4435 (5 %) | 7956 / 8925 / 7200 (9 %) | as now |
| A3 for 1 % of the field, mag | 0.026 | 0.025 | 0.040 |
| A4 surface of a disc of 3 f | 0 | 2.9 / 4.7 / 2.4 % | **6.7 / 11.3 / 6.1 %**, bound 5 % |
| A5, A7 | ok | ok | ok |

- **H1 fails by day and at night, as expected.** Geometry alone does not do it.
- **H2 fails by A4 alone.** At a gain near 60 the share w, 0.002 at 3 f, still leaves a tenth.
- **A fault of H2 that no bound asked for:** where the display runs out of white the target cannot be reached, and the gain ran to
  the end of the search (10⁶): a white blot of hundreds of pixels in place of a star. A law needs a bound of its own there.
- **The earlier study said less than it seemed.** "Nothing is lost from −6° on" holds for its four bright bodies. Fainter points
  are lost at −6° in the model, and on the laptop at −9° too. And at night the picture of today already shows points that the eye
  does not see, in wide fields: the default is a camera and not the eye.
- With every pixel taken for 1.28′ H2 still loses nothing, but on the phone it shows about three times as many false points.

Records of the skies: artifacts `record-*` of the run, for 30 days.

# Step 1 again, once: H3 on new skies

Written on 2026-12-31, **before the run**, allowed by the user. One law, one run. If it fails, the subject is closed and the hint
on the card stays.

**H3** is H2 with its two faults mended and nothing fitted:

1. From point to disc the gain fades in magnitudes: gain^w, with the same w, in place of 1 + (gain − 1)·w.
2. The gain ends where the brightest pixel of the point is at 0.9 of white. A point that is there without it has a gain of 1.

**Skies.** 14 that no law has seen (`SCENES` in `scenes.mts`): haze of an optical depth of 0.3, a full Moon in the twilight, a white
night at 60° N, 45° S, a mountain of 2600 m, and a moonless night at 50° N; with the Sun from +20 to −20°. H3 is judged on these alone.

**Gate of the model (A0), new**, on pictures of the same new skies at 70, 30, 10 and 3°, where the picture's own error is under
0.2 mag:

- within 3 mag of the bound c: model and picture within 0.3 mag; farther off: within 0.5 mag;
- the same verdict, unless the picture is within 0.1 mag and its own error of the bound.

At least 25 pictures must be fit to be compared, 8 of them within 3 mag of the bound.

**Bounds.** A1 to A7 as above, on the three displays (A7 with 0.001 mag for the search of the gain), and

- **A8**: no more pixels at 0.95 of white and more than with H0.

Expected: A1 may fail by day, where white may be reached before the target; the rest should pass.

| | |
|---|---|
| A0 fails | No verdict, and the subject is closed |
| H3 fails a bound | The subject is closed |
| H3 passes all | A step 2 may be proposed: the law in the renderer, on a branch, and then observers |

    node --experimental-strip-types lab/perceptual-equivalence/scenes.mts <name of a pair of scenes>
    node --experimental-strip-types lab/perceptual-equivalence/again.mts <folder of the records>

## Result of the repeat: no verdict, the subject is closed

Run 53027776670, 2026-12-31. All 14 skies were recorded and no control failed.

**A0 failed by one picture of 50.** 20 were near the bound; the worst difference was 0.44 mag and none was outside its allowance. One
verdict differed: Jupiter with the Sun at +20°, at 10°: model 0.53, picture 0.27, bound 0.5.

H3 by the model, **which is no verdict**: every bound held on the three displays.

| | H0: phone, laptop, monitor | H3 |
|---|---|---|
| A1, lost | 30, 34, 30 % | 0 |
| A2, false | 426, 410, 345 views | the same |
| A3 | 0.026 | 0.038, 0.037, 0.040 |
| A4 | 0 | 0.7, 0.8, 0.6 % |
| A5, A7 | held | held |
| A8 | 0 | 0 |
| largest gain | 1 | 68, 113, 51 |

- The expectation that A1 would fail by day was wrong.
- The gate contradicts itself: it allows the model 0.3 mag near the bound, but a verdict may differ only within 0.1 mag of it. The
  difference that failed it, 0.26 mag, is one that it allows. That was seen after the run and changes nothing.
- With every pixel taken for 1.28′, as the app does today, H3 has 826 false views on the phone against 60 with H0: the law
  needs the true angle of the pixel, which a browser does not tell.
- With 5 cd/m² reflected by the glass, H3 loses 11, 28 and 20 views.

Nothing goes to the renderer. The hint on the card stays.
