# The exposure of a place: the law (2026-12-23). FROZEN, then REJECTED by gate 1 (RESULT.md)

**Frozen by the user's word on 2026-12-23, as it stood at 86c023e.** Nothing in it changes after a frame is seen. If a gate fails, the law has failed: no gate moves.

Everything the renderer needs is fixed here: what is measured, where, how it is averaged, its history, the response. Reference: `law.py`. Only synthetic fields were used: no frame, no witness, no eclipse. No renderer code exists.

## The field

`L(x, t)`: all the light of a pixel, already added: scene, air, points, discs, and the stray light of the eye (CIE 146) that the display draws. As a luminance
it is today's mesopic mix with the eye's own m. Retinal degrees: a CSS pixel is 0.0213.

## M, what the eye as a whole is adapted to

| | sampling | mean |
|---|---|---|
| naked eye | the sky map, 2048 directions, as now; it holds no disc of any source | over solid angle, as now |
| magnified field | the meter's cells over the whole frame, everything in them, the Moon too | of the **logarithm**, every cell alike; photopic and scotopic apart |

Between them, as now: `ln M = share ln M_sky + (1 - share) ln M_field`, share = min(1, 1 / magnification^2).
History, as now: low-pass of ln M, tau = 0.4 s; the field of the last frame; after a reset it starts settled.

## A, what a place is adapted to

Cells of 4 CSS px. `e = (L/M - 2)+` of every *pixel*, then averaged over the cell. g: the meter's pooling Gaussian, sigma 0.1655 degrees, cut at 3 sigma along each axis,
weights renormalised at the frame's edge.

    D = g*e                     light above what the eye as a whole bears
    F = g*(e L) / g*e           its mean luminance, weighted by itself; ln F = share ln F + (1 - share) ln F of the whole frame
    r = ramp(D/F, 0.03, 0.05)   linear. D/F is the share of the pooling area that this light fills
    V                           the light around the place, summed with the eye's scatter function (CIE 146)
    A = max(M, min(max(V, r F/q), 8000 cd/m2)),   q = 4.4

A is bilinear between cells. **History: none.** A follows the light of its own frame. The retina's local gain settles within about 0.1 s, and the gaze follows what moves:
a state tied to the screen would flash the Moon white at every turn of the view.

## The response

    K = key(M),  T = min(K/M, key(A)/A)
    shown = L K/M                       up to L = 2M
          = max(2K, K + T (L - M))      beyond

`key(A)`: today's up to max(M, 50 cd/m2), from there the fourth root of A, as today's lunar exposure has it. The part M of the light goes through the eye's rods and
cones (its m), the rest through the place's (m of A). Where A = M this is today's formula. Then the tone curve, unchanged.

At a fixed place more light is never shown darker.

## What differs from the candidate the user accepted

| candidate | now | why |
|---|---|---|
| F = L^5/L^4, 1 degree | F weighted once, the meter's own Gaussian | shaded crescents came out 17-25 codes too dark; the first trial had uniform ones |
| q = 4 | 4.4 | see "Margin" |
| F reaches as far as its Gaussian | r and the cut at 3 sigma | planets within 13 degrees of the Moon vanished in its glow; bright stars turned grey |
| - | V | without it the glow is white, or flares as the Moon leaves the frame |
| max(..., L key(A)/A) | max(2K, K + T(L - M)) | keeps today's contrast of a crescent at dusk |
| - | A at most 8000 cd/m2 | the Sun has to dazzle: about a sunlit ground of albedo 0.25 |

3 %, 5 %, q, 2 and 8000 are choices of the display, not measurements. The points' share is 2.6 % at most.

## Predictions (`trial.txt`, `phase.txt`), codes of 255, today -> law

- **Margin.** Full Moon: -2 to +0.4. The two crescent frames (lit 0.109) pull apart: at a dusk sky of 0.3 cd/m2 `evening` +1.6 to +5.1, `crescent` -2.3 to -4.0. **Gate 1 can
  fail on them.** In a brighter sky (3) `crescent` reaches -6.7, and contrast in `evening` 16 %.
- Points of light, moonless to dusk, any brightness: unchanged. Near the Moon they fade into its glow, bright planets last.
- Planets as discs: Jupiter 175 -> 207, Saturn 154 -> 194, Venus 202 -> 223, from about 8 px instead of 22; smaller ones no longer burn out.
- Thin crescents to the naked eye get lighter: lit 0.08 by 6, lit 0.05 by 27.
- The glare of a low Sun weakens: at 2 degrees 255 -> 232, at 6 degrees 219 -> 195. By day at most 10.
- The brightest dusk, 13 M: 185 -> 146. Up to about 4 M unchanged.
- Rings. Beside the full Moon the sky is 95 to 14 px from the limb, then 116, falling to 96 at 6 degrees; the candidate had 95 throughout. A crescent in a sky of 3 M has a dark
  edge, 121 -> 98, as wide. Round the last light of the Sun a step of 15.
- Dimming the Moon by 10^5: never lighter as it dims, always lighter than the sky at twice its light.

## Named hold-out

The grey glow round the full Moon. The law was not tuned to remove it. After the implementation its cause is looked for, before a merge, even if every gate is green.

## Outside the law

A star's disc in extreme zoom keeps the tone of its own that it has now (`display.star`): a filter, not an adaptation. It needs the light-weighted mean of the field, which M
no longer is, so that is kept beside it.

## V: what it may know

Accepted by the user on 2026-12-23. The contract bars a source's *identity* from choosing the response, not its physical light from making the image on the retina:

    physical flux of the sources -> scatter in the eye -> V(x) -> A(x)

- **Invariant.** Any source of the same flux and shape at the same place gives the same V and the same result. Its name or kind cannot change the formula, and after V(x) nothing
  knows who sent the light.
- **Inputs:** the flux at the eye, and the geometry that the scatter needs. **Barred:** display RGB, any luminance already exposed, and whether the source is in the frame.

## Made exact at the freeze

Left open by the words above, settled before any code; no number changes.

- L, M, D, F, V and A are compared as luminances of the eye as a whole (its m). The place's own m needs a photopic and a scotopic value: those of the light that sets A, V or F
  (F's as `g*(e Y) / g*e` and `g*(e V') / g*e`), scaled to A and mixed with M's own in the proportion (1 - M/A) : M/A, so that nothing jumps where A = M. m of A is MES2 of that pair,
  and `key(A)/A` is taken of the pair's luminance under it.
- Stray light carries the scotopic flux of its source. The Sun is up only over a state of cones alone, where this changes nothing.
- The stray light is evaluated once per cell inside the meter, per pixel on the display. With the glare switched off V is 0, as is the glare in L.
- The magnified field's M reads the same cells as A: ln of each cell's mean L, photopic and scotopic, not below 1e-6 cd/m2.
- Both parts of a pixel's light keep its chromaticity and the present colour adaptation; each passes the rods and cones of its own state.
