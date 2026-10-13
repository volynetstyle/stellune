# Planetary validation and numerical limits

Audit date: 2026-10-12. This describes the current CPU reference and WebGL2 renderer,
not a promise of calibrated accuracy for every planetary dataset or GPU.

## Responsibilities and contracts

| Boundary | Contract | Remaining limit |
| --- | --- | --- |
| `types`, `fields`, `validation`, `catalog` | Metres, named field semantics, 12 spectral samples, mapping, provenance and validated physical ranges | Catalog priors and appearance maps are not calibrated observations; accepted metadata does not imply every semantic participates in transport |
| `spice`, `astronomy/ephemeris`, `world`, `observation/model` | DAF SPK 2/3, frame 1, kernel/segment priority, centre chains, PCK orientation, loaded LSK constants; coverage-only analytic fallback | Single-number Julian dates, JavaScript Date leap-second limitation, no stellar aberration/IERS correction or binary lunar libration |
| `geometry`, `detail` | Analytic reference ellipsoid; positive radial DEM; conservative whole-body aperture | Variable DEM tracing is approximate and does not guarantee the nearest root |
| `brdf`, `illumination` | Finite solar-disc quadrature, Lambert/Hapke/Ross-Li/ocean models, spectral material values | Finite quadrature; approximate Hapke roughness and ocean slope distribution; Ross-Li coefficients do not automatically enforce hemispherical energy conservation |
| `media`, `rings`, `transport` | Beer-Lambert transfer, layer normalization, direct and local multiple scattering, foreground/ring composition | Finite path sampling and approximate multiple-scattering closure; no global 3D coupled atmosphere/cloud solver |
| `data`, `resources`, `resourceQueue` | Explicit numeric conversion, checked finite samples, area resampling, FIFO/cancellable bounded downloads | Limited binary formats, no general scientific-file decoder or terrain streaming engine |
| `scene/planetaryFields`, `planetaryUniforms`, `planetaryPasses`, `planetaryBodies`, GLSL | Float32 upload, spectral packing, GPU min/max hierarchy and transport, reduction, LOD/cache/lifetime | Hardware texture limits, four atmospheric layers, one dynamic cloud layer, twelve occulting bodies, finite LUT/integration resolution |
| `observations` | Response integration and radiance/flux comparisons before display transfer | Piecewise-linear reconstruction of a 12-sample spectrum cannot recover unmeasured spectral structure |
| Display/optics passes | Coverage, spectral-to-colour transfer, exposure and effective PSF | Visual RGB maps and effective PSF profiles remain display/instrument approximations |

Validated inputs are treated as immutable. Replace an asset or field to change
geometry/materials; mutating its arrays after compilation invalidates cached
extrema, textures and transfer fields. Rays and illumination directions are unit
vectors in body-fixed coordinates; CPU distances are metres and GPU body lengths
are divided by the reference x radius.

Application actions invoked by asynchronous renderer callbacks or the lab retain
the application's reactive runtime. A changed simulation date must update both
the scene and its DOM controls; updating only the engine snapshot is not a passing
end-to-end result. Runtime capture keeps the existing batched/microtask scheduler.

## Geometry and mapping

Without a DEM, all three reference radii participate in analytic intersections and
normals. The closest-approach discriminant avoids cancellation for distant misses.
Ray limits select actual roots, not interior points at clipped interval endpoints.

A DEM has one channel, metres and an explicit positive datum. Its actual surface is
`r(lambda, phi) = datum.radiusMeters + h(lambda, phi)`, and every radial distance
must remain positive. A zero DEM defines a sphere even for an oblate reference
ellipsoid. Geodetic-normal displacement is not implemented.

The maximum radial height bounds a sphere. Constant fields therefore have analytic
roots and radial normals, including tangents. Variable fields retain 256 samples /
32 bisections on CPU and 96 samples / 18 bisections on GPU. CPU's initial acceptance
is 0.01 m; GPU's is 1e-7 body radii. These are algorithm settings, not global spatial
accuracy bounds: two roots or a tangent between samples can still be missed.

The min/max GPU atlas preserves extrema for odd and very rectangular rasters,
clamps child indices and does not average geometry. It currently supplies global
bounds. A sampled tile at a chosen mip level does not prove that an entire angular
ray footprint stays in that tile, especially at the seam/poles; such local
rejection was removed. A genuine conservative tile traversal remains future work.

Equirectangular longitude is periodic and polar rows are clamped. Planetographic
mapping uses the ellipsoid-of-revolution latitude conversion; triaxial geometry
with planetographic raster fields is rejected. Each ocean mask and each cloud
epoch uses its own mapping. Cloud advection respects east/west longitude signs.
Packed physical textures clamp within each group's own polar rows, avoiding
bilinear leakage into the next four spectral channels.

## Atmosphere, rings and spectral transfer

CPU atmospheric altitude is a radial difference from the reference ellipsoid.
Exponential density is normalized analytically using `expm1`. Its normalization,
ray-independent phase geometry and cell transmission are compiled/reused where
possible. Transmission-only integration does not allocate scattering spectra at
every path sample. Variable cloud values scale local extinction/scattering.

The GPU uses small spherical transmission/scattering LUTs normalized to the x
radius, then integrates local radial layer coefficients along view rays. Those
LUTs are not exact for an arbitrarily flattened or horizontally inhomogeneous
atmosphere. CPU plane-parallel and GPU local spherical multiple-scattering closures
are different approximations, not interchangeable high-accuracy references. Solar
cosine discretization and finite scattering orders remain explicit limits.

The GPU's local cloud correction permits optical-depth multipliers below one as
well as above one. It works in log transmission to avoid `0 * Infinity` for opaque
cached paths. A cached zero remains zero: float32 transmission underflow has
already lost the information needed to reconstruct a subsequently thinned column.
This is another reason the cached solar correction is an approximation, not an
exact heterogeneous-atmosphere integrator.

Phase functions compare incident and outgoing photon propagation directions.
Lookup rays toward sources reverse both directions, so the multiple-scattering
cosine uses `incomingMu * mu`, not an extra sign reversal. Direct HG/Rayleigh
normalization is checked independently. Float32 phase asymmetries that round to
exactly -1 or 1 are rejected by the renderer.

The GLSL segment integral uses its analytic small-optical-depth series, including
the vacuum limit. It no longer divides a cancelled `1 - exp(-tau)` by an arbitrary
extinction floor. Thin-layer density normalization uses the same series principle.

Ring depth is piecewise linear in radius, grey, and measured normal to the plane.
The CPU search is logarithmic. Finite thickness regularizes grazing paths; exactly
in-plane paths use fixed quadrature (128 CPU / 32 GPU samples), not a general
finite-volume ring intersection solver. CPU composition preserves atmospheric
light in front of the ring, attenuates rear light, and attenuates ring light through
the foreground atmosphere. Rings also attenuate direct sunlight into the medium.
GPU foreground splitting follows view-path sample boundaries, so near-ring partial
cells remain approximate. Eclipse-dependent diffuse multiple scattering is not a
global shadow-coupled solution.

Coverage is a separate display quantity: the maximum opacity of the three mean
four-channel transmissions, combined with grey ring transmission. All 12 spectral
radiance channels remain intact. A gas planet has no reflective surface material,
but its reference lower boundary is opaque; it is not a transparent atmosphere
integrated through the planet's centre.

Ocean diffuse spectra retain all bands on GPU, and Hapke reference reflectance
uses the same explicit value/fallback as CPU. Sensor filters are integrated at the
union of response and spectral knots; the product of two linear segments is
integrated analytically. Narrow filters between spectral samples are retained,
without inventing finer spectral detail.

## Time, coverage and binary ingestion

SPK tests exercise both byte orders, types 2/3, analytic Chebyshev values and
derivatives, record endpoints, segment/kernel priority and centre cycles. PCK
phase tests exercise linear, quadratic and cubic phase coefficients. LSK tests use
nonstandard constants and check the implicit TDB equation with a 30 microsecond
tolerance imposed by the returned Julian-day representation.

Only `SpiceCoverageError` permits an analytic provider fallback. Invalid epochs,
malformed kernels, unsupported frames/types and cyclic centres propagate errors.
A planet centre is replaced with its system barycentre only when its own segment
coverage is missing, and that approximation is recorded. A failure elsewhere in
the centre chain does not silently trigger the substitution.

FITS supports primary/image HDUs, including empty primary HDUs before an image,
big-endian samples and explicit scaling. TIFF supports uncompressed chunky strips
with uniform bit depth/sample format. Raw/PDS needs complete dimensions, sample
type, byte order and offset. Truncated structures, non-finite samples/scaling and
64-bit integers outside the exact Float64 integer range are rejected. Compressed,
tiled, planar-separate, arbitrary nodata-mask and georeferencing pipelines still
require explicit upstream preprocessing. Fractional area resampling preserves
the input mean for both upsampling and downsampling.

Non-image FITS extensions and random groups are rejected instead of interpreting
table payloads as physical image samples.

## Independent checks and commands

| Check | Independent reference / tolerance |
| --- | --- |
| `tests/planetary-reference.test.ts` | Analytic sphere roots, bilinear weights, exponential atmospheric column (`1e-7` transmission), solid-angle phase normalization (`5e-7`), area conservation, narrow-filter integrals, binary fixtures and ring/atmosphere transfer (`2e-5` normalized radiance) |
| `tests/spice.test.ts` | Synthetic DAF/PCK/LSK fixtures; real bundled kernels through all nine sky bodies at three epochs compared with Astronomy Engine (`60 arcsec`, `2e-4` relative distance); body/local-frame range preservation and fallback/error boundaries |
| `tests/e2e/planetary-numerics.spec.ts` | Production GLSL compiled in WebGL2, float framebuffer readback: sphere/distant-miss geometry, spectral poles, vacuum/thin transfer, density, spectral ocean diffuse, east/west cloud advection, phase normalization, hierarchy extrema |
| `tests/e2e/planetary.spec.ts` | Actual render pipeline: Lambert radiometry/flux reduction, observer-relative occultation, progressive loading/cancellation and framing/tracking |
| Existing CPU/resource/astronomy tests | Field semantics, BRDFs, ring physics, calibration comparisons, resource queue/cache, observer projection and application contracts |

GPU numerical fixtures use about 1e-6 tolerances away from geometric degeneracy.
The tangent fixture allows 5e-4 body units: near a double root, error scales with
the square root of float32 epsilon. This is a fixture-specific tolerance, not a
universal error bound. Passing a GLSL formatter/parser is not proof of a compiled
or physically correct GPU program; the readback test is a separate requirement.

```powershell
pnpm.cmd test
pnpm.cmd lint:glsl
pnpm.cmd exec playwright test tests/e2e/planetary.spec.ts tests/e2e/planetary-numerics.spec.ts --project desktop-chromium
node --experimental-strip-types tools/benchmark-planetary.mts
```

If Playwright's browser is absent, point `STELLUNE_CHROMIUM_PATH` at an installed
Chrome/Chromium executable. This audit ran GPU checks using installed Chrome.
Other browser engines and physical GPU/driver combinations were not certified.
CSPICE differential fixtures, calibrated images for every body and a guaranteed
first-hit terrain traversal remain separate validation work.

The default TypeScript checks currently report three pre-existing unused helper
functions in `shared/math.ts`. Application/test/tool type checks also run with
`--noUnusedLocals false` to isolate semantic errors; this does not alter project
configuration or claim that the default check passes. The installed
`typescript-eslint` rejects TypeScript 7 before linting. No dependency versions
were changed as part of the planetary audit.

## Reproducible CPU benchmark

Validation result for this audit: **136/136 CPU tests**, **7/7 Chromium browser
scenarios** (planetary numerical readback, five planetary scenarios and UTC time
controls), **37/37 GLSL syntax files**, and a successful production Vite build.
Application/test/tool semantic type checks pass with the isolated flag described
above; the default unused-local and ESLint blockers remain.

`tools/benchmark-planetary.mts` loads the relevant modules from Git HEAD into a
temporary directory, sharing their dependencies with the working tree. It checks
hit parity/distance, scattering values and aperture flux before timing. Three
warmups precede seven measured repetitions; the report uses medians. This isolates
module changes against commit `bd9a189d357ca99ec0fb207e8c3e33fde209875d`, rather than
the partially edited files present at the beginning of this conversation.

The recorded Node v25.2.0 run is in [planetary-benchmark.json](planetary-benchmark.json).

| Synthetic workload | HEAD median | Working median | Ratio |
| --- | ---: | ---: | ---: |
| 1500 ellipsoid rays | 0.347 ms | 0.197 ms | 1.76x |
| 1500 variable-DEM rays, 257 x 129 raster | 10.633 ms | 4.694 ms | 2.27x |
| 1500 constant-DEM rays | 9.508 ms | 0.206 ms | 46.25x |
| 100 discrete-ordinate problems | 5.227 ms | 3.840 ms | 1.36x |
| 32 x 32 Lambert aperture | 31.077 ms | 13.156 ms | 2.36x |

Maximum ray-distance difference in this fixture is below 1.7e-9 m; its scattering
and aperture checksums agree. Timing varies with JIT/host load. Constant-DEM speed
comes from changing an iterative problem into analytic sphere roots. These results
are not frame-rate measurements, not complete-scene speedups, and not evidence
that variable terrain no longer misses small features.
