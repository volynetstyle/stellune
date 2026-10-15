# Synthesized camera projection (experimental)

Select **Synthesized (experimental)** under **Observation settings → View → Sky projection**.
The API/preset/preference value is `certified`. Perspective remains the initial mode.
The new mode supports the existing 0.0001°–185° vertical FOV range, horizon/free orientation,
roll, drag, cursor-anchored zoom, touch rotation, object framing, and picking.

## Model and scope

The supplied v0.1 family composes normalized stereographic projection with
`B(u) = (1 + a(1 - |u|²))u` and `W(x,y) = (x + epsilon*x*y*(1-x²-y²), y)`.
The camera uses the example coefficients `a = 1/8`, `epsilon = 1/128`.
The same-ray FOV sweep and local singular-value maps are documented in
[projection-distortion.md](projection-distortion.md).
`src/projection/certificates/certified.ts` also exposes the circular reference projector
with configurable, validated parameters. Its parameter object is copied and frozen.

The Python synthesizer, independent rational verifier, original theory and example
certificate are preserved in `tools/projection/`. The example certifies the exact-real
model with `t = 3/5`, screen radius 1 and 28 inverse steps. It does **not** certify
every camera zoom, the rectangular adapter, JavaScript rounding, or GLSL rounding.
No perceptual advantage or conformality over a finite central region is claimed.

## Rectangular viewport and FOV

The circular domain is circumscribed around the viewport. With aspect `A = width/height`,
let `D = sqrt(A²+1)` and `g(r) = r(1+a(1-r²))`. Screen coordinates map into the disk
as `(A*ndc.x, ndc.y)/D`. This includes all four corners without stretching the disk into
an ellipse or leaving blank screen corners.

For the public vertical FOV `f`, calibrate `t = tan(f/4) / g_inverse(1/D)`.
The underlying stereographic plane half-height is `2*t/D`. Geometry APIs retain their
existing convention of FOV on the shorter axis, converting axis angles with `g_inverse`.
Thus the midpoints of the relevant opposite screen edges preserve the requested angle;
the circular FOV is separately `4*atan(t)`. It can exceed the viewport's horizontal
or vertical FOV. The screen center remains fixed and locally isotropic. The nonradial
term vanishes at both edge-midpoint axes, so this calibration applies to both axes.

The shader and CPU helpers extend the disk warp by identity outside its boundary to
project offscreen geometry continuously and handle pointers beyond the viewport.
The circular reference projector rejects points outside its domain. The offscreen
extension has no v0.1 certificate and is not differentiable across the disk boundary.

## Rendering and arithmetic

The inverse uses two scalar bisections: 40 iterations on the CPU and 28 in GLSL.
GPU tests compare executed shader rays and projected points to CPU camera geometry;
these are measured tolerances, not an IEEE-754 error proof. Fullscreen ray inversion
adds shader work, so the mode is exposed as experimental.

All prepared scene layers share the forward/inverse mapping, including sky/background,
planets, stars, grids, upright labels, and selection markers. Perspective-frustum culling
is disabled for these angular layers, and the existing segment cap test prevents lines
from crossing the antipode through the viewport.

Pixel solid angle divides the stereographic solid angle by `det(D(W o B))`.
The optical kernel uses the calibrated central pixels-per-radian scale; the point-source
footprint follows an area-equivalent local scale, normalized relative to that center.
This preserves integrated point flux. It is a scalar PSF approximation: a complete
anisotropic PSF transported by the full local Jacobian remains future work. Viewport
aspect changes invalidate optical kernels and analytic body size caches.

Renderer and lab callbacks run in the owning store runtime context. Attachment captures
restored camera/time values before setters can publish new snapshots. The roll input
keeps its current text while focused, so frame updates cannot overwrite an unfinished edit.

## Reproduction

From the repository root:

```powershell
python tools/projection/synthesizer.py tools/projection/example_requirements.json -o tools/projection/generated_certificate.json
python tools/projection/verifier.py tools/projection/generated_certificate.json --requirements tools/projection/example_requirements.json
python -m unittest discover -s tools/projection -p 'test_*.py'
pnpm test
pnpm typecheck
pnpm test:typecheck
pnpm tools:typecheck
pnpm exec playwright test --config tools/testing/projection.playwright.config.ts --project desktop-chromium
pnpm exec playwright test tests/e2e/projection.spec.ts --project desktop-chromium
```

Unit tests cover the circular boundary, invalid parameters, the example inverse-error
bound against a higher-precision iteration reference, rectangular FOV at portrait,
landscape and extreme aspect, numerical pixel Jacobians, object framing, poles,
roll, off-center principal points, and very narrow/wide FOV. Browser tests cover actual
GPU rays, back-hemisphere projection, flux conservation, antipode clipping, gesture
anchors, scene picking, and persisted settings for both synthesized and stereographic modes.

Validation on 2026-10-13: 117 Node tests, 4 Python tests and the exact-rational verifier,
18 shader/photometry/controller cases across Chromium, Firefox and WebKit, plus 4 full
scene/persistence cases in Chromium passed. Production build, all three TypeScript
configurations, GLSL parsing and formatting passed. The installed typescript-eslint
rejects the project's TypeScript 7 API; ESLint was additionally run with the already
installed TypeScript 6.0.3 API via a temporary local resolver, without changing dependencies.
