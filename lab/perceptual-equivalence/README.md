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
