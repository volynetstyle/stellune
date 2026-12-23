# Every full moon of 2021 at the horizon: a blind sweep (rules fixed 2026-12-23, before any colour was computed)

**Question.** Is the violet Moon of [README.md](README.md) (2021-07-23) an outlier of the model, or what the model shows
at every low full moon?

**Model.** `src/` and `public/` of `76bbb82`, unchanged. Kyiv, flat field, clear-sky defaults (aerosol 0.08), on
SwiftShader. The air is the same all year, so only geometry differs between the points: where the Sun is, the Moon's
phase and distance. Real July haze or January cold are not in the model.

## Which moments

Found by code (`sweep.mts events`), none by eye:

1. A full moon is a maximum of the Sun–Earth–Moon angle in 2021. There are 12.
2. The moment is when the Moon's centre, with refraction, crosses **+0.25°** going down.
3. **Series 0:** the crossing nearest to each full moon, 12 points. This is the question as asked.
4. **Series −1 and +1:** the crossings before and after that one, 12 points each. The witness was seen about 26 h before
   the full moon of July 24, so it belongs to series −1 and would be missing from series 0.

## What is recorded

The view is that of `panel.png`: 1852 × 852, 1.41° high, centred on the Moon. Means over 15 × 15 pixels:

- **centre** of the disc; **top** and **bottom**, the points 0.6 radii above and below it, each refracted by itself;
- **sky**: left and right at 3 radii, at the centre's altitude; **glow**: the same at 1.15 radii.

Each as CIE 1976 u′v′, twice: **scene**, the light before the eye, and **screen**, the sRGB of the page after the eye's
adaptation. The witness is a statement about the screen; the scene tells whether the sky or the eye makes the colour.
Also recorded: the Sun's altitude, the phase, the Moon's distance, any Earth's shadow.

## Judgement

- **The axis** points from D65 toward the Moon's middle in `panel.png`, sRGB (69, 39, 102). The score s of a place is its
  u′v′ less D65, projected on that axis. The main score is that of the disc's centre on the screen.
- **An extreme:** July has the largest s of the 12 points of its series. By chance alone this happens once in 12.
- **On its own:** it is the largest, and (s − median) / (1.4826 · MAD) of the 12 exceeds 3.5.
- Both are given for series 0 and −1. Series +1 is given for context and decides nothing.
- Described, deciding nothing: the same for the scene and for Moon less sky; Spearman's correlation of s with the Sun's
  altitude over the 36 points.

**Known before the colours.** The moments were computed first (`events`; geometry only). July 23 is found at 00:36:28 UTC, 35 s
from the witness. In series −1 the Sun stands at −11.9° in July, at −12.5° on September 20 and at −12.4° on November 18.
If the Sun's depth makes the colour, these two must look like July: their s is given beside it.

**Reproduction.** Before the sweep is read, `render.mts` must give the six colours of `panel.png` within 8 of 255 in
every channel. If not, the sweep describes the model but says nothing about the witness as it was seen.

The sweep cannot show that any of these colours is right. Nothing here is compared with an observation.

## Correction to the instrument (2026-12-23, after the first run, CI 51298347209)

The first run's *scene* colours of the disc are void. The app keeps the Moon's own light in a target apart (`lunar`), and
the script read only the light in front of it, so the disc's centre came out equal to the sky beside it. The *screen*
colours do not depend on this and had been read by then. The script now adds the two targets. The moments, places, axis
and limits are as above. The screen colours of the second run must equal those of the first.

## Result (2026-12-23; run 51299842883, `out/sweep.json`; sheet of the 36 views in `out/sheet.png`)

**Reproduction fails its limit.** The violet Moon and the blue glow come back, but the worst channel is 32 of 255 off
(limit 8): the Moon stands about 35 px further left, and the sky is 14–15 less blue. The cause of the sky's difference
is not known. So the sweep describes the model, not the exact colours of `panel.png`.

**The second run is not equal to the first,** as the correction required: a screen value moves by up to 0.003 in linear
light, and s by up to 0.003. One verdict changes with it: July's *Moon less sky* in series −1 falls from z 3.65 to 3.44
and from rank 1 to 4. It decided nothing.

**July on the screen:** rank 3 of 12 in series 0; rank 1 of 12 in series −1 with z = 1.8. An extreme there, but not on its
own.

Series −1, the disc's centre, by the Sun's altitude:

| month | Sun | s, screen | light before the eye, u′v′ | Moon, cd/m² | sky, cd/m² |
|---|---:|---:|---|---:|---:|
| **July** | −11.9° | **0.132** | 0.417, 0.536 | 1.4 | 0.0036 |
| November | −12.4° | 0.122 | 0.417, 0.536 | 1.5 | 0.0027 |
| September | −12.5° | 0.120 | 0.417, 0.536 | 1.4 | 0.0027 |
| October | −17.8° | 0.075 | 0.418, 0.536 | 1.3 | 0.0015 |
| August | −17.7° | 0.075 | 0.418, 0.536 | 1.2 | 0.0015 |
| June | −6.6° | 0.047 | 0.366, 0.510 | 1.6 | 0.30 |
| December | −6.2° | 0.039 | 0.350, 0.502 | 1.9 | 0.47 |

- September and November, named beforehand, look like July. The calendar date is not the cause.
- **The light is red, not violet.** From July to November the Moon's light has one and the same colour, and it lies on the
  other side of D65 from violet (s = −0.025). The screen shows it violet at −12° and pink at −18°.
- So the violet arises after the atmosphere: in the model of the eye or in the display. Which of its steps does it is
  asked in [SURFACE.md](SURFACE.md), with the adaptation switched off.
- −11.9° is the strongest sample, not a maximum: there is none between −8° and −11.9°.
