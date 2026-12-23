# The exposure of a place: definition and candidate (2026-12-23). NOT FROZEN

CONTRACT.md is accepted with its thresholds. Before the law is frozen it has to say, causally, what "the luminance to which this place of the
retina is adapted" is. No renderer code, no witness and no eclipse has been used here: only arithmetic on synthetic fields.

## Definition

The input is one quantity: `L(x, t)`, all the light that reaches the place x of the retina, XYZV, already added up and with the eye's own veil in it.

| state | what it is | made from |
|---|---|---|
| M(t) | what the eye as a whole is adapted to | the history of L over the whole field |
| F(x, t) | the light around the place | the history of L near x, on the retina |
| A(x, t) = max(M, F/q) | **what the place is adapted to** | M and F only |

"History" is a low-pass in the logarithm with the eye's present τ = 0.4 s; after a reset it starts settled.

The pixel's light *now* is the stimulus, not the state. It enters the response, never A by itself.

Forbidden as inputs of M, F, A and the response, directly or through something made from them: which object it is, which target the light came from,
the illuminance or phase of a named source, `litFraction`, whether the Moon is in view, a kind of surface.

## Candidate

    F(x)  = g * L^5 / g * L^4,  g a Gaussian of 1 degree on the retina; or the same mean over the whole field, if brighter
    shown = max( min(L, 2M) key(M)/M,  L key(A)/A ),   q = 4

The first answer is the eye's to its surroundings, and saturates at twice their light. The second is the place's own. The tone curve follows, unchanged.
All light passes the rods and the mesopic mix on the way. At a fixed place more light is never shown darker. A pixel up to 2M is shown
as today whatever lies beside it.

The numbers 1 degree, 4, q = 4 and 2 are choices of the display, not measurements. q was set so that today's lunar levels are met.

## Arithmetic (`feasible.py`, `fields.py`, `local.py`, `sweep.py`, `candidate.py`)

| family | why it is out, or not |
|---|---|
| one state for the whole eye | the Moon at night is white (code 255) |
| a mean of the light around the place | flattens a wide sea: contrast 0.79 for 0.50 |
| two states, F over the whole field, weighted by light | does not notice a thin crescent, which burns out; beside Sirius a brighter pixel is darker |
| only the local pool of 1 degree | seas of a disc of 15 degrees are flattened by more than 5 % |
| the candidate | levels within 2.3/255 of today, contrast within 1.2 %, never rises as the disc dims |

These are synthetic discs. They say that the gates *can* be met, not that they are.

Two mistakes were made and mended on the way: an earlier form jumped at L = qM, and the synthetic veil was first that of a point with magnified light. Results
of both were discarded.

## Two conflicts to settle before the freeze

**1. The eye's state knows the Moon today.** For the exposure, `meter.wgsl` measures a magnified field *without the Moon's disc*. That is an object's identity.
Code of the disc's lit part, synthetic:

| M of a magnified field | full Moon | 1000 cd/m² | crescent, 300 | |
|---|---|---|---|---|
| today's display | 206 | 196 | 182 | |
| without the Moon (as now) | 207 | 194 | 180 | forbidden by the definition |
| with it, weighted by light (as now for all else) | 173 | 156 | 162 | fails gate 1 |
| with it, mean of the logarithm | 207 | 194 | 180 | holds until the disc fills about 85 % of the view |

The candidate takes the last one. It changes the exposure of every magnified view: the sky beside the Moon gets darker, and planets change too.

**2. "Frames without the Moon: identical bit for bit" cannot hold for a law blind to objects.** What tames the Moon must also act on the Sun's glare, Venus and
the brightest stars. To the naked eye, pixels up to 2M stay the same; brighter ones near such a light do not.

Proposed amendment of that one sub-gate, before any result:

> To the naked eye, without the Moon and its glare, every pixel with L <= 2M is identical bit for bit. Other pixels, and magnified views, may change.
> The change is measured for each frame and shown to the user, who decides, before a merge.

No other threshold changes.

## Known and not covered by a gate

The glare beside the full Moon becomes visible: about code 95 on a sky of 70, where today it adds next to nothing. Its edge is where the light reaches 2M.
The naked eye needs a grid of F that is not computed now; its GPU cost is unmeasured.
