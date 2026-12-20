# M2a | Lambert raster investigation, 2026-12-15

The archived [M2 experiment](m2.md) changed the pixel integral and illumination
as well as the scalar normalization. On Intel Iris Xe the 0.029 px observation
is reproducible in linear GPU weights before exposure, half storage or display.

## Jupiter

The 640 × 360 scene from `checks/scenes.mts` emitted the same centre
(320, 179.905228) and radius 5.342046 px for both implementations.
The common CPU reference uses the sky phase and the body-to-Sun tangent
projected on the camera right/up axes. Its azimuth is −0.454333 radians.
The control used −0.422606 radians. Each row below retains all preceding changes.

| Change | Absolute relative flux error | Relative L1 | Whole centroid error (px) |
| --- | ---: | ---: | ---: |
| Production | 0.0000009% | 0.83494% | 0.009937 |
| Analytic denominator | 0.467542% | 1.14764% | 0.009937 |
| Refined quadrature | 0.006399% | 0.19827% | 0.006242 |
| Body-relative illumination | 0.005201% | 0.00944% | 0.000070 |

The production-to-trial centroid distance is 0.009988 px over the full disc.
Using the invariant's 8 × 8 blocks and 0.001 peak cutoff gives 0.028547 px.
Adjacent step maxima are 2.89e-8, 0.027636 and 0.004123 px. Maxima need
not occur in the same block and cannot be added. The scalar alone preserves
the centroid to float precision. Screen normalization conceals the flux error
of the old quadrature. This experiment does not trace the 42 display codes
through the rest of the pipeline or authorize changing an image reference.

## Reproduction

Run `pnpm check:m2a` on `19d8f51`, whose production tree is unchanged. The check applies the
archived source hunks in memory, loads isolated pages and reads the single
probed Jupiter instance. A diagnostic compute kernel replays the WGSL pixel
functions, 64-lane sum order and screen basis in float32. It bypasses the
sprite draw, visibility, exposure, adaptation, blending and display.
`checks/out/m2a.json` records the two geometries, common-reference errors,
matrix and pixel offsets. `checks/out/m2a-weights.f32` is interleaved raw
production weight, screen-normalized, analytic and refined analytic weight.
The matrix forces the disc path even at the 0.7 px switch.

The [CPU integral](../checks/lambert.ts) rotates each pixel into light-aligned
coordinates, clips the illuminated chord to the pixel and evaluates its
antiderivative. Transverse integration uses eight-point Gauss–Legendre panels
split at projected corners. Doubling from four panels stops when relative
image L1 change and independent total residual both fall below 1e-5, or
fails at 512. Observed maxima were 9.61e-6 and 4.01e-8 respectively.
These are empirical convergence checks. The [unit cases](../tests/lambert.test.ts)
also check the known full-phase quadrant and quarter-phase half-disc integrals.

## Matrix

Six radii (0.7, 1, 3, 12, 24, 48 px), four phases, three equal x/y offsets
(0, 0.25, 0.5 px), and five light directions (+X, −X, +Y, −Y, +X/+Y diagonal)
give 360 cases. Opposite axis lights serve as negative orientation controls.
Each entry is the maximum relative L1 at that phase, expressed as a percentage.

| Phase | Production | Scalar change only | Refined |
| --- | ---: | ---: | ---: |
| 0° | 29.276 | 33.834 | 0.0125 |
| 30° | 19.771 | 27.585 | 0.0083 |
| 90° | 109.285 | 64.089 | 0.0135 |
| 150° | 95.678 | 380.693 | 0.3914 |

The worst refined L1 occurs at 48 px, 150°, diagonal light, offset 0.25.
Maximum refined flux error is 0.2352% and maximum centroid error is
0.01820 px. Scalar-only whole and block shifts stayed below 9e-8 px.

## Decision

Target a pixel-integrated Lambert observation with body-relative illumination
and analytic normalization. Keep the expensive refined kernel as evidence.
At 0.7 px it can take 275² samples per pixel. No general error bound follows
from this grid, especially for thinner crescents or the shortcut above 64 px.
A shipping approximation needs independent accuracy and cost checks there.
Production, M0, the image references and M3 remain unchanged.
