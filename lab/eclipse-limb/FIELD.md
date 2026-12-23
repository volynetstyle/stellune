# `eclipse.limb`: contract draft and rules of its compact form (2026-12-23, before any number below is computed)

The lunar JPEG is gone (PR #7), so the field is taken up again. This file says what production will hold, and how its
compact form is judged against the ray tracer. It is about compression and geometry. It is **not** a new comparison with an
eclipse: that stands where `README.md` left it (2011 W within 0.15 dex, 2011 E +0.33 dex, 2019 Tycho 1.8 mag too dark,
2008 a weak witness).

## Contract (draft)

- **Quantity.** At a point of the Moon, per band, the share of the Sun's flux that arrives past the Earth *and its clear
  air*: `B_b = S_b(Earth + 100 km) + A_b`.
  - `S_b(Earth + 100 km)`: the sunlight that passes more than 100 km above the ground, unbent. It is `moon.eclipseShadow` with the
    occulting ellipsoid raised by 100 km, the existing code.
  - `A_b`: everything that passes lower, refracted, dimmed and singly scattered. It is the limb field, and it is never negative.
  - Without air the sum is `moon.eclipseShadow` again. The two are not an old term and a correction: they are two sources
    with two directions, so each can meet the surface's opposition surge by itself.
- **Atmosphere.** One stated clear sky for the whole Earth: US 1976 and the renderer's `CLEAR_SKY` (stratospheric aerosol
  0.006, ozone 320 DU), with the sulphate sizes of `diffuse.py`'s first case. It is not the observer's air (`?aod` does not
  change it), nor an eclipse's real one. The choice moves the umbra's brightness far more than any error below: 12.1 mag
  at the centre for this sky, 14.8 for a volcanic one.
- **Not in it:** clouds, volcanic years, limb asymmetry of a real day, multiple scattering, O₂ and H₂O bands, a Danjon factor.
- **Boundary.** The field gives an incident light and its direction. The surface keeps its one law and its one surge. No
  `if (eclipse)` in the surface.

## Step 1: brightness (rules frozen here)

**Reference** (`field.py`): `limb.py`'s rays and `diffuse.py`'s scattering, unchanged, with four things made exact that
production needs and the lab had simplified: the renderer's limb darkening per band instead of a grey 0.6; the distance of
the lunar point and of the Sun as inputs; the Sun's arc split between rays under and over 100 km; the ellipsoid's outline (ΔR by
position angle, to first order, as in `realsky.py`).

**Compact form.** ln A_b on 16 bands × N nodes along the shadow, read linearly. The coordinate is t = separation / (earth − sun) inside
the geometric umbra, and d = (separation − earth) / sun outside it, up to where the Sun clears the 100 km. `earth` is
the solid ellipse's radius toward the Sun, as in `moon.eclipseShadow`. Candidates, cheapest first:

- **F1:** one table at the middle distance of the Moon; the coordinate alone carries the distances.
- **F2:** tables at the Moon's 356 500 and 406 700 km, linear in distance.
- **F3:** tables at 356 500, 381 600 and 406 700 km, linear between them.
- **F4:** F3 at two distances of the Sun, 0.9833 and 1.0167 au, linear between them.

N is the least of 64, 96, 128, 192 that passes with the form taken.

**Judged on** states that are no node: the Moon at 369 000 and 394 000 km with the Sun at 0.9833, 1 and 1.0167 au, every
20 km across the shadow, all bands. The sphere first; then the ellipsoid, at 0°, 45° and 90° from the pole.

**Measure:** ε = |ΔA_b| / (S_b + A_b): the error of the light that is there.

**Gate:** ε ≤ 0.01 everywhere on the sphere. The first form that passes is taken. For the ellipsoid the error is reported
against the same 0.01; if it fails, the size and place are written down and the user decides: no factor is fitted to it.

**Reported, deciding nothing:** the error in CIE Y; the share of scattered light; the reference's own convergence (twice
the solar nodes, half the step in p): it must be under 0.002, or the reference is mended first.

## Step 2: direction (the surge)

RING.md showed that the ring's surge is not the central one (up to 11 %), and that two circular moments per band carry it. For this
sky the ring is symmetric about the shadow's axis, so its azimuthal distribution is known at every point, and the surge
is a function of the place, the band and the observer. Its compact form is written here, as an amendment, after step 1
and before any of its errors is computed. Gate: 1 %, as in RING.md.

## Step 3: production

Only after steps 1 and 2: `moon.eclipseShadow` keeps its meaning; `eclipse.limb` becomes an observable with its own budget; the
CPU integral and the shader read the same numbers.

## Known before the start: what the screen will show

The totally eclipsed Moon is about 12 to 9 mag darker than the full Moon: some 0.05–1 cd/m². The Moon's own exposure
(`adapt.wgsl`, `state[31]`) follows its luminance only down to 50 cd/m², so the light will be right in the scene
and nearly black on the screen. This is the display defect already found with the violet Moon ("separately exposed
radiance components are not compositional"). It is quarantined by the user. Nothing here works around it: no gain on the
eclipsed Moon, no lifted field.

## Result of F1–F4 (2026-12-23, `field.py`): none passes, and the reference is not converged

| form | 64 nodes | 96 | 128 | 192 |
| --- | ---: | ---: | ---: | ---: |
| F1, one distance | 80 % | 80 % | 80 % | 80 % |
| F2, two distances of the Moon | 50 % | 25 % | 20 % | 20 % |
| F3, three | 50 % | 25 % | 14 % | 10 % |
| F4, three, and two of the Sun | 49 % | 24 % | 13 % | 8.4 % |

Largest ε over the six states; the gate is 1 %. Two causes: near the umbra's edge (4540–4660 km) ln A bends within tens of
kilometres and evenly spaced nodes miss it; and between the tabulated distances the light moves across features that
stay fixed to neither coordinate (F4 is still 2.6 % off at p95 with 192 nodes).

The reference failed its own rule: 0.84 % against 0.2 %. Found by halving steps one at a time:

- On the axis itself the Sun's image is a whole ring that a ray either feeds or not; 0.05 km between rays is too coarse there.
- `limb.py` sets the integrand to zero at each ray's closest approach, where it is 0/0. The loss is half a step of the path at
  its densest point: the bending is 0.06 % low at every height (light lands up to 5 km off), and the transmission is
  off by 5.6 % at 0 km, 1.1 % at 5 km, 0.3 % at 15 km. `diffuse.py` takes the limit there and is right.

## Amendment 1 (2026-12-23, after that result and before any number of F5)

- **Reference:** the integrand's limit at the closest approach, from the next two nodes, as in `diffuse.py`; finer rays near
  the axis. The rule stays 0.2 %. What this changes in `limb.py`'s published numbers is reported.
- **A new form, F5: the air's rays instead of the field.** Along a ray only a few things depend on the air: the bending per
  unit of refractivity and the columns of air, ozone and the two aerosols, all functions of the closest approach. They do not
  depend on the band, the Moon's distance or the Sun's. So the program keeps those columns at M heights, multiplies them by
  the bands' cross-sections, and integrates over the solar disc for the distances of the moment. There is nothing to
  interpolate in distance. The columns come from the same `CLEAR_SKY`, so production can make them itself, with no file.
- The scattered light is a table: ln of A_scat · D² at 16 bands × 8 points across the shadow.
- The result is still read from N nodes along the shadow (the shader needs a table), now crowded at the edge: equal steps
  of asinh((x − x_edge) / 60 km) from the axis to the end of the field.
- **Sizes, cheapest first:** (M, N) = (64, 96), (96, 128), (128, 192), (192, 256); heights crowded to the ground as h = 100 km · v^1.5;
  8 Gauss nodes over each solar arc.
- **Gate, states, measure:** unchanged: ε ≤ 0.01 everywhere, the same six states. The size that passes first is taken.
- If F5 fails too, no other form is tried without the user.

## Result of F5 (2026-12-23, `field.py`, `out/field_f5.json`): it does not pass

| heights × nodes | 64 × 96 | 96 × 128 | 128 × 192 | 192 × 256 |
| --- | ---: | ---: | ---: | ---: |
| largest ε | 32 % | 23 % | 15 % | 9.3 % |
| p95 of that state | 6.4 % | 3.1 % | 1.7 % | 1.1 % |

The largest error is always on the shadow's axis. By the amendment's rule no other form is tried without the user.

The mended reference still misses its own 0.2 % on the axis itself (0.62 % at x = 0). At the other points checked, from 20 km out, it
is within 0.04 %. On the axis it needs rays 0.003 km apart.

## Diagnostics (`diagnose_field.py`, `out/diagnose_field.json`; they decide nothing)

One state (the Moon at 369 000 km), nine distances from the axis, the largest error over the bands:

| | x = 0 | 100 km | 1200 km | 2280 km | 4000 km | 4540 km |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 192 heights, summed as they are | 11 % | 5.2 % | 4.2 % | 1.6 % | 0.25 % | 0.12 % |
| 192 heights, summed over 8001 rays between them | 1.3 % | 1.6 % | 0.55 % | 0.75 % | 0.07 % | 0.03 % |
| 128 heights, the same | 1.6 % | 1.7 % | 0.20 % | 6.9 % | 0.14 % | 0.17 % |

- **Most of the error is the sum, not the form.** The same 192 heights are 5–10 times nearer when the rays between them are
  laid densely before the solar disc is integrated.
- **The rest is where the heights stand.** At 2280 km the light comes from the tropopause, where the bending has a kink;
  a node there is missing. What is left on the axis (1.3–1.6 %) has not been traced: the bending taken in proportion to
  the refractivity is a candidate.
- **`limb.py`'s defect did not matter for what is published.** Mending the closest approach moves Y by at most 0.004 mag
  and any band by at most 0.0045 dex, at all nine points. The first comparison's residuals are 0.03–0.5 dex. Its
  numbers stand, and its code is left as it was.

## Open, for the user

1. Whether to try one more form: the same rays with a node at the tropopause and a dense sum, on the unchanged gate. Its cost at run
   time is the question: the dense sum cannot run in a frame, so it would be made ahead, once per eclipse distance.
2. The contract itself: one clear sky for the whole Earth, `CLEAR_SKY`.
3. What the screen does with such light (above). Without it the field is right and almost unseen.

## Decisions of the user (2026-12-23, after F5)

- **The contract is accepted:** one clear sky, `CLEAR_SKY`. It is Stellune's clear state of the air, not a reconstruction of a
  historical eclipse. Clouds, volcanic aerosol and a day's weather belong to a future atmospheric state, not to the
  geometry of an eclipse.
- **F6 is accepted as the last form,** and only after the oracle is mended: the closest approach in `limb.py` itself, and
  convergence of 0.2 % on the axis too. Then F6 is frozen, run once, and passes or fails on the same gate, max ε ≤ 1 %. No
  coefficient after the result. **If it fails there is no F7:** either a richer table is stored or the limb is deferred.
- **The display does not judge this contract.** `eclipse.limb` is accepted radiometrically, before the display. A visual
  regression of an eclipse comes only after the display is mended.

## The oracle, mended (2026-12-23, `oracle.py`, `out/oracle.json`)

- `limb.py` takes the limit at the closest approach; `field.py`'s rays are equal to its rays to 4e-16.
- The sum between rays is by midpoints, and a cell in which a circle about the axis starts or stops to touch the solar disc is
  cut into 64: on the axis the whole ring switches on inside one cell, and that was the 0.62 %.
- **Convergence: 0.069 % at most** (rule: 0.2 %), at 33 distances from the axis and all bands, with everything twice as fine at once.
  On the axis itself it is 0.069 %; from 2400 km out, under 0.022 %. The scattered light: 0.0075 % of the light there.

## The parts of the form against the oracle's (`diagnose_parts.py`; no error of F6 is in it)

| part | how far off |
| --- | --- |
| one band's rays for all, the bending by the refractivity (F5) | a ray lands up to 7.6 km off, its light 3.5 % |
| 192 heights, read linearly | up to 18 km at 10.9 km; 8 % of the light at 1.9 km |
| 192 heights and a node at 11 km | up to 30 km at 10.9 km; the same at 1.9 km |
| scattered light from 8 places, by the square of the distance (F5) | up to 1.7 % |

Just under the tropopause the bending goes as the root of the distance to it, so one node at the break does not make the cell
under it straight. This is known before the run and nothing is added for it. Logarithms instead of straight lines
change nothing.

## F6, frozen (2026-12-23, before it is computed; the last form)

- **Sky and physics:** `CLEAR_SKY`; the oracle's rays. Each band has its own refraction, as in the oracle, not one for all.
- **Heights:** F5's 192, h = 100 km · v^1.5, and one more at the tropopause, 11 km, where US 1976 breaks its temperature gradient.
  Nothing else is added.
- **Sum:** the oracle's own (`direct`: its midpoints, its cells at the solar edge, its 24 nodes over the Sun), on rays read
  linearly between the 193 heights every 0.05 km.
- **Scattered light:** a table of ln A_scat at `field.py`'s 18 places (every 400 km in the umbra) and two distances of the Moon, 356 500 and 406 700 km, linear
  in distance.
- **Made ahead,** for the distances of the moment, into F5's 256 nodes along the shadow; nothing is integrated in a frame.
- **Judged** as before: the six states, every 20 km, all bands, max ε ≤ 1 %. One run. Then passed or failed; no F7.

## Result of F6 (2026-12-23, `out/field_f6.json`, CI run 51345396068): it fails

**max ε = 4.6 %; the gate is 1 %.** All six states fail.

| Moon, km | Sun, au | max ε | band, nm | at, km | p95 | max in CIE Y |
| --- | --- | ---: | --- | --- | ---: | ---: |
| 369 000 | 0.9833 | 4.2 % | 417.5 | 2120 | 0.36 % | 0.48 % |
| 369 000 | 1 | 2.9 % | 417.5 | 2140 | 0.39 % | 0.80 % |
| 369 000 | 1.0167 | 2.2 % | 467.5 | 2200 | 0.39 % | 1.12 % |
| 394 000 | 0.9833 | 3.7 % | 442.5 | 1840 | 0.37 % | 1.11 % |
| 394 000 | 1 | 4.4 % | 417.5 | 1860 | 0.34 % | 0.68 % |
| 394 000 | 1.0167 | 4.6 % | 417.5 | 1880 | 0.34 % | 0.43 % |

- The error is over 1 % at 1800–2280 km from the axis, where the tropopause's caustic lies, and barely (1.04 %) at 80–100 km.
  Beyond 2300 km it is under 1 % everywhere.
- Two local runs before it were cut off, one by a time limit and one by the user's order to use CI. Neither wrote or printed a
  number.
- Whether the heights or the 256 nodes along the shadow leave the rest at the caustic was not separated.

By the user's rule there is no F7. No compact form under 1 % was found in this class. What is left is the user's choice: store a
richer table, or defer the limb. Production is untouched.

## Status (the user, 2026-12-23): `eclipse.limb` is DEFERRED, not failed

- The physical contract is defined, the oracle converges to 0.07 %, the simple forms are exhausted, and no form under 1 % has been
  found. Production is untouched.
- The question to come back with is an engineering one: how much memory and preparation does a representation cost that
  resolves 1800–2280 km well enough for 1 %? The first step is to separate the ray heights from the nodes along the shadow.
- The display comes first: separately exposed components of one light must be added before they are exposed.
