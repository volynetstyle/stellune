# An unexpected low Moon (2026-12-23)

A violet Moon with a deep blue glow, setting behind a flat horizon. The model showed it before anyone asked for it: no
requirement, test or tuning in this repository names this view. It is recorded as a witness.

**Rule.** Nothing is tuned for this case. A later change may alter this picture, but only for a reason proved
elsewhere, and that change says so here.

**What it does not show.** Nobody has compared the colours with an observation, and their cause has not been traced.
The witness proves what the model does, not that the sky does it.

## State

| | |
|---|---|
| Commit | `76bbb82` (master, published to the site on 2026-12-22 11:59 UTC) |
| Seen | 2026-12-23 11:17, UTC+2, on the user's GPU |
| Sky time | 2021-07-23 03:37:03, UTC+3 (00:37:03 UTC) |
| Place | Kyiv, 50.4501° N, 30.5234° E, 179 m; landscape `Flat field` |
| Air | aerosol depth 0.08; the panel's other values are not in the picture |
| Atlas layers | all off |

Computed by the same commit, without refraction:

| | altitude | azimuth | |
|---|---:|---:|---|
| Moon | −0.31° | 226.31° | 98.1 % lit, phase 15.7°, 366 155 km, 32.6′ across; not in the Earth's shadow |
| Sun | −11.88° | 36.38° | nautical twilight, on the other side of the sky |

The Moon is geometrically below the horizon: refraction alone lifts it into view and flattens it.

## Pictures

- [observed/panel.png](observed/panel.png): the view with its settings, at the time above. The Windows taskbar is cut
  off. The field is about 1.41° high, from the Moon's width of 329 px.
- [observed/zoom.png](observed/zoom.png): a closer view, about 0.86° high. **Its time is not recorded.** The Moon
  stands about 0.18° lower than in `panel.png`, so it is some two minutes later.

Mean sRGB of 7 × 7 pixels in `panel.png`:

| place (x, y) | observed |
|---|---|
| Moon, top (950, 315) | 82, 43, 102 |
| Moon, middle (950, 430) | 69, 39, 102 |
| glow, right (1120, 380) | 36, 38, 85 |
| glow, above (950, 280) | 39, 39, 86 |
| sky, left (300, 300) | 49, 39, 62 |
| sky, above (600, 100) | 55, 42, 64 |

## Again

`render.mts` renders the view of `panel.png` with the checkout it stands in. The centre of the view is an estimate
from the picture, and values hidden in the panel are taken at their defaults.

The first run (CI 51297595797) showed no Moon: the app puts Kyiv in another landscape, whose ground covers it. The view
needs `land=field`, as the panel says.
