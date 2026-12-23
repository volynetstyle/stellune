# The Sun's disc near zero phase: pre-registration (2026-12-23, before any number below was computed)

`EXTENDED.md` found that one central angle for the Sun's disc fails 1 % only at α = 0 and 0.05° (1.9 %). The user keeps
it as a bounded exception. This closes the question left there: can a visible Moon show those states?

**Geometry, before any computation.** Seen from a lunar point, the observer lies inside the Earth's disc (radius θ_E).
If the whole Sun is visible from the point, its centre is at least θ_E + r from the Earth's centre, r being its radius. So
α ≥ r, about 0.267°. The failing states cannot occur in full sunlight. They need the Earth to cover part of the Sun: the
penumbra. There the light comes from the uncovered part, which `EXTENDED.md` did not compute.

**Computed:** K_ext, the surge averaged over the visible part of the limb-darkened Sun, against production's k at the
Sun's centre.
- The Earth: a sharp disc of θ_E, for D = 356,000, 384,400 and 407,000 km. Its air is not in this step.
- The Sun's centre: from the shadow's axis outward to θ_E + r + 1°, in steps of 0.01°, where any of the Sun is visible.
- The observer: |o| = 0, 0.25, 0.5, 0.75, 0.9 and 1 in 32 azimuths.
- The Sun: 401 × 401 points over its disc, r = 0.2666°. Halving the step must not move K by more than 0.001.

**Reported:**
1. Full sunlight: max |ln(K_ext / k)|. **Pass: ≤ 0.01.** Then the Sun needs no exception outside an eclipse.
2. Penumbra: the same, and the error as a share of the uneclipsed light, f · |K_ext − k| / k with f the visible share of
   the Sun's light. The largest of each by f.

**What follows.** Production is not changed by this step. If 2 stays at or below 1.9 %, the exception stands as written.
If not, its bound was wrong: the new one is recorded, and the user decides whether it still stands.

## Result (2026-12-23, `sun_disc.py`, `out/sun_disc.json`)

Halving the step moves K by at most 6e-5.

**1. Full sunlight passes: at most 0.47 %.** The largest is at α = 1.55°, where the law ends. The smallest α that occurs
is 0.27°. Outside an eclipse the Sun needs no exception.

**2. In the penumbra the error reaches 3.0 %, so the bound of 1.9 % was wrong.** `EXTENDED.md` took the whole disc where
the Earth covers part of it. The uncovered part lies further from the observer, so production's surge is too strong:

| visible share f of the Sun's light | max error | median | max as a share of the uneclipsed light |
|---|---:|---:|---:|
| under 1 % | 3.0 % | 1.9 % | 0.03 % |
| 1-10 % | 2.9 % | 1.7 % | 0.25 % |
| 10-30 % | 2.6 % | 1.4 % | 0.65 % |
| 30-60 % | 2.2 % | 0.9 % | 1.02 % |
| 60-90 % | 1.7 % | 0.4 % | 1.02 % |
| over 90 % | 0.7 % | 0.1 % | 0.67 % |

The largest errors belong to points that have almost lost the Sun. The medians are over the grid, not over real eclipses.
The Earth is a sharp disc here: in the deep penumbra the light through its air (`RING.md`) adds to this.

By the rule the new bound is 3.0 % of the penumbra's direct light, 1.02 % of the uneclipsed light. Whether the exception
stands is the user's decision.

## Decision (the user, 2026-12-23): a bounded exception

Production keeps one central angle for the Sun. Its bounds are three and are quoted together:

| | bound |
|---|---:|
| ordinary illumination (whole Sun) | ≤ 0.47 % |
| partial eclipse, of the local direct sunlight | ≤ 3.0 % |
| partial eclipse, of unobscured sunlight | ≤ 1.02 % |

There is no integral over the Sun's crescent: the relative error is large only where the direct light itself vanishes.
