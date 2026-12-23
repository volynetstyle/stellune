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
