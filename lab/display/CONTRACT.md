# One light, one exposure: contract and witnesses (2026-12-23, before any change of the renderer)

**Accepted by the user on 2026-12-23 with these thresholds.** The definition of the adapted place and the candidate law: LAW.md.

## The invariant

> Components of one retinal light field get no separate non-linear exposure before they are added.

At a place of the image: `L = L_object + L_air + L_points + L_glare`, in XYZV. Then one mapping `shown = M(L, state, place)`. The mapping may
depend on the eye's state, on the place and on the light around it. It may not depend on which part of the light came
from what.

## What breaks it now (`display.wgsl`, `adapt.wgsl`)

- The sky, the air in front of the Moon, points and the Sun's glare are exposed with `adaptation[0]`. The Moon's disc *and its
  glare* are exposed with `adaptation[31]`, and the two are added after that. This is the only such sum.
- The Moon's light also skips the rods and the mesopic mix that every other light passes. That matters for a dim Moon.
- `adaptation[31]` follows the Moon's luminance only down to 50 cd/m². It is a second defect: mending the sum does not mend it.
- A star's disc has an exposure of its own too, but it is given to the whole light of the pixel, so it keeps the invariant.

The separate exposure had a reason: at night the eye is adapted to the sky, and one exposure for the whole view would show the full
Moon as a white hole. So the repair is not to delete it, but to make it a property of the *place*.

## Shape of the repair (to be frozen with its numbers before it is judged)

`exposed = T(place) · L`, with one T for all the light of a pixel. T follows the luminance to which that place of the retina is
adapted: the surroundings' in the sky, the disc's own mean on the disc, and a continuous passage between them through the glare.
Its law is the eye's, for any bright source; nothing in it is called Moon, twilight or eclipse.

Rejected in advance: a weighted mean of the two exposures by their share of light. It mends the colour, and yet the
luminance would still be the old sum of separately exposed parts.

## Witnesses and gates (frozen here)

**0. The invariant itself.** Move any share of a pixel's light from one target to the other (0, 25, 50, 75, 100 %), all else held: the
shown pixel changes by at most 0.5/255.

**1. The ordinary Moon does not regress.** Frames `fullmoon`, `moonzoom`, `crescent`, `evening`, and a Moon by day (to be named by its
instant before the run), against master:
- the disc's mean shown luma: within 5/255;
- the contrast of the maria, the ratio of the 10th to the 90th percentile of the disc's shown luminance: within 5 %;
- the share of the disc's pixels that are clipped: not larger;
- ~~frames without the Moon in view and without its glare: identical bit for bit.~~ Replaced, accepted by the user on 2026-12-23, before any result:
  **without magnification, in scenes without the Moon and its glare, every pixel with L <= 2M is identical bit for bit.** Above 2M changes are allowed and reported.

Named before the run: the Moon by day is `t=2026-09-04T05:00:00Z&look=moon&fov=30` (Sun at 15.5 degrees, Moon at 61, half lit). Clarified before the run: on a crescent
"the disc" is its lit part, the pixels whose lunar light is above a quarter of the lit part's mean. The dark side gets the glare that is now added honestly, and belongs to the named glow.

`quarter` is no witness: the Moon is behind the ground there.

**2. The violet Moon** (2021 July 23 and August 21, `ablation.mts`, reproduced to 0.10/255):
- D, the colour difference between the two months, at most 25 % of today's 0.0582;
- the violet score s at most 0 in both. Without the two exposures it was −0.022 and −0.021;
- where the disc sends more light than the air beside it, it is not shown darker than that air. Today it is.

**3. A dim Moon, artificial.** The full Moon's light multiplied by 1, 10⁻¹ … 10⁻⁵ in a night sky, nothing else changed:
- the disc's shown luminance never rises when its light falls;
- while the disc sends at least twice the light of the sky beside it, it is shown lighter than that sky.

**4. The eclipse is not used.** It tunes nothing and is not looked at until the repair is frozen and has passed 0–3. Then it
is a downstream witness, recorded whatever it shows. The limb's light is deferred, so in totality there is earthshine only.

**Rules.** All of 0–3 must pass. A gate does not move after a result. If 1 and 3 cannot be met together, that is reported as it is: it would say
that one law cannot serve both, and the user decides.

## Not in it

The colour adaptation (it is a law of vision and is not judged here), aerosol, the tone curve, the exposure of the sky, and
any new Moon colour.

## Reports before a merge (2026-12-23, asked for by the user; not gates)

1. Every changed pixel above 2M and the magnified scenes: maximum and mean.
2. Venus, bright stars and the Sun's glare, apart: the price of having no rule for an object.
3. GPU cost.

The grey glow round the full Moon is a named hold-out (LAW.md). The eclipse is opened only after all of this.

The law is frozen (LAW.md). A gate that fails by any amount has failed: 5.1/255 is not 5.
