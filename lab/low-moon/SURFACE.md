# The violet window: the Moon's colour over the Sun's and the Moon's altitudes (rules fixed 2026-12-23)

**Question.** The calendar of [SWEEP.md](SWEEP.md) has nothing between −8° and −11.9° of the Sun. Its strongest sample
stands at −11.9°; that is not a maximum. Where is the violet window, how wide is it, and does it depend on the Moon's
altitude? C = f(h_Sun, h_Moon), with the air fixed.

**Model.** `src/` and `public/` of `76bbb82`, unchanged; clear-sky defaults (aerosol 0.08); flat field; SwiftShader.

## How the two altitudes are set

Nothing in the app is overridden. One real instant is kept, and the observer moves over the Earth: where the Moon stands
at a given altitude is a circle on the globe, and along it the Sun's altitude changes.

- **Instant:** in July 2021, before the full moon, when the Moon's phase seen from the Earth's centre is 20°. A smaller
  phase would not reach −18° with the Moon at the horizon.
- **Sun's altitude,** without refraction: −18, −17, every 0.5° from −16 to −4, then −3, −2, −1 and 0°. 31 values.
- **Moon's altitude,** centre, with refraction: 0.25, 1, 2, 4 and 8°. In all 155 places.
- Of the two places that fit, the branch with the lower greatest latitude is taken for the whole surface. Height 179 m.

Found by code (`places`; geometry only): the instant is 2021-07-22 15:23:40 UTC, the places reach latitude 63.6°. What
still changes among them: the phase, 19.6–20.8°; the Moon's distance, 0.3 %; the azimuth between Sun and Moon, 160–170°. The ground is in view only at 0.25°.

## What is measured

View, places on the disc and score s as in SWEEP.md. Each point twice: as the app is (`eye on`), and with the eye's
chromatic adaptation off (`chromatic=0`, an existing switch). Also the light itself, before the display.

## Judgement

For each altitude of the Moon, for s of the disc's centre on the screen, eye on:

- **Window:** where s ≥ half its largest value. **Top:** where s ≥ 0.9 of it. Edges by linear interpolation; an edge at
  the end of the grid is *open*. If the top is wider than 2° it is a plateau, and no peak is named.
- **Eye or light,** by the largest s with the eye off over that with the eye on: below 0.5 the adaptation makes the
  violet, above 0.8 the light does, between them both.
- **Are two altitudes enough?** The surface at 0.25° must predict the six darkest points of SWEEP.md, series −1 (June,
  July, August, September, October, November: other phases, distances and places), within 0.015 of s. If not, C needs
  more than h_Sun and h_Moon even at one air.

The aerosol is not varied. C = f(h_Sun, h_Moon, τ, α, …) follows when the aerosol model is finished for its own sake.
Nothing in the model is changed for this window, and nothing here is compared with the real sky.
