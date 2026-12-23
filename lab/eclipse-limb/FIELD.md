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
