# Moon surface v1: the contract (accepted by the user on 2026-12-23)

The lunar asset describes a surface. It is not a picture of the Moon, and it does not know what colour the Moon has
today. That arises at render time: surface → geometry of the light → opposition → sunlight, earthshine, eclipse →
atmosphere → eye.

## What the asset is

One number per place: **Y(x)**, the relative photopic reflectance of the surface at one fixed reference geometry.

| | |
|---|---|
| Quantity | reflectance (I/F) at i = 30°, e = 0°, g = 30°, weighted by ȳ × the solar spectrum; relative, dimensionless |
| Level | free. The disc's integral is closed on ROLO at run time, as now; no level of the map reaches the screen |
| Frame | mean Earth / polar axis; simple cylindrical; centre 0° longitude; north up; pixel-registered |
| Size | 2048 × 1024 to begin with, as today. Another size needs its own reason |
| Coding | one channel, its transfer function written down; coding error under 0.5 % of the value |
| Beside it | source files with sha256, the build script, the licence, and the places where the source had no data |

## What the asset is not

- **No colour.** The local spectrum is separable from ROLO's to Δu′v′ 0.0019, under the 0.004 budget
  (`lab/moon-spatial-colour`).
- **No light.** No shadows, terminator, limb darkening or slope shading. This is tested, not promised (S below).
- **No opposition, phase, earthshine or eclipse.** They belong to the reflection operator and to the source.
- **No aesthetic stretch.** `moon.jpg` is an sRGB visualisation, and this is its known defect.

## What the renderer promises around it

ρ(x, λ) = k(λ, geometry) · Y(x) · P(i, e, g). Today P is Lommel–Seeliger, and k closes the lit disc on ROLO with the
opposition surge. The surface knows incoming light, not its cause: no branch for an eclipse or for earthshine.

## Already proved, and the bounds

| Part | Bound | Where |
|---|---|---|
| Local spectrum left out | Δu′v′ 0.0019 | `moon-spatial-colour` |
| Opposition law | grey, B = 4.118, below 1.55° | `moon-opposition/KMOON.md` |
| Earthshine over the Earth's disc | 0.76 % (compression) | `EARTHSHINE.md`, in production |
| Eclipse ring by two moments | 0.59 % (compression) | `RING.md`; production deferred |
| Sun's disc, no eclipse | 0.47 % | `SUN.md` |
| Sun's disc, partial eclipse | 3.0 % of the local direct sunlight, 1.02 % of the unobscured | `SUN.md` |
| **Luminance pattern** | **not met: RMS 0.14, 0.13 and 0.19 mag at 5°, 30° and 90°** | `moon-spatial-colour`, against WAC |

## The last question: which Y and which P

The ladder of the roadmap; one step up only when the simpler one fails.

- **M0** `moon.jpg` with Lommel–Seeliger (now).
- **M1** Y(x) from calibrated WAC reflectance with Lommel–Seeliger.
- **M2** the same Y(x) with one phase and limb law for the whole Moon.
- **M3** that law with two sets of parameters, maria and highlands.
- **M4** Hapke's parameters per place.

The candidate is built from WAC. It may not be judged by WAC alone.

### Witnesses

| | Data | Independent of WAC | Judges |
|---|---|---|---|
| **E** | DSCOVR EPIC, whole-disc images of the Moon, bands 443, 551 and 680 nm (`DSCOVR_EPIC_L1A_LUNAR`, 462 files, 2015–2026; near side around full moons) | yes: another craft, camera and calibration | pattern and limb near full moon |
| **C** | Clementine UVVIS, the pipeline of `moon-opposition` | yes | the phase law at chosen places, if its frames suffice |
| **W** | WAC with Hapke's parameters | **no** | 30° and 90°, as agreement only |
| **S** | the LOLA terrain | yes | that Y does not follow slopes: no light left in the map |

**The gap.** EPIC sits near the line to the Sun and sees the Moon only near full. No free resolved images at 30–120° have
been found: USGS describes the ROLO images, but no download was found. Until C is shown to serve or another witness is found,
phases far from full are *agreement with WAC*, not proof, and the contract must say so.

### Proposed gate

Per 1′ patch of the lit disc, both normalised to the disc, away from the limb as in `moon-spatial-colour`:
**RMS ≤ 0.05 mag and p95 ≤ 0.10 mag against E.** That is about a third of today's error. The user accepted it; it is not a
threshold of vision. Before any candidate is compared, E's own floor is measured (one date against another). If the
floor is over half the gate, the gate cannot be judged with E, and that is reported.

### What v1 claims, and what it does not

- The spatial field Y(x) is validated independently, by EPIC, near full moon.
- At g = 30–120° the split into surface × photometry is checked for agreement with WAC and its model.
- There is **no independent image-level validation** at those phases, so v1 does not claim that its transfer over phase
  is independently validated there.
- This is a gap in the evidence for the split, not in Y(x). No phase information goes into the asset to cover it, and it
  does not block v1.

## Not in v1

Terrain and shadows at the terminator; colour of single craters; the limb of the eclipse; aerosol; the violet twilight
regime (it is not a property of the surface). Beyond 70° of latitude WAC's normalised maps have no data: what fills it
is written beside the asset.

## Then

Accepted contract → pre-registration (reduction, choice of EPIC dates, order of the ladder, one run) → the winner
replaces `moon.jpg` in a branch from `master` → Moon surface v1 is frozen.
