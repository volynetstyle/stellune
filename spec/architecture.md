# Stellune rendering architecture contract

**Draft v1 · Physical observation, frame scheduling and presentation.** The implementation
notes describe the renderer after M10. Requirements describe the destination of M0–M10. Budgets marked
*proposed* are hypotheses for measurement. The [M2–M10 record](m10.md) holds the measurements and the
requirements that remain unmet.

**Frame cost should follow the information the observer can resolve.** Adding an object expressible
with existing primitives changes source data and its tests. It requires no change to the scheduler,
render passes, shader selection logic or display. Increasing invisible detail must leave the steady
frame's field work unchanged. Count data access, preparation and residency separately.

| Question | Authority |
| --- | --- |
| What does a quantity mean and how much error can it have? | [Observable definitions](semantics.ts), `tolerance(id, case)` and [freeze](freeze.json) |
| What does a detector receive? | [Observation Oracle](observation.md), [Float64 reference](observation.ts) and [witnesses](../tests/observation.test.ts) |
| Who computes it, when, at what cost and with what evidence? | This contract and the [migration sequence](#10-migration-sequence) |
| What was measured on a particular revision? | [Validation history](validation.md) and the run artifacts for that revision |

Existing frozen checks remain binding. A new target cannot relax one. To promote a proposed physical
limit, specify the domain, units, error terms and oracle in `semantics.ts`, use the shared tolerance
in the check, bump the observable version for changed meaning and review the `pnpm freeze` diff.
Keep changes of physics separate from comparisons of equivalent implementations. Production has
no dependency on `spec/`, `checks/` or GPU readback for correctness.

**Implementation** · [Ownership](#1-ownership) · [Observation](#2-the-observation-operator) ·
[Data and lifetime](#3-data-lifetime-and-packing) · [Invalidation](#4-invalidation-and-frame-order)

**Verification** · [Physical acceptance](#5-physical-acceptance) · [Work and memory](#6-work-and-memory) ·
[Budgets](#7-performance-budgets) · [Measurements](#8-measurement-protocol) · [Gates](#9-acceptance)

## 1. Ownership

| Owner | Inputs → result | Boundary |
| --- | --- | --- |
| [Application clock](../src/app/runtime/clock.ts) | Requested UTC, site, Earth orientation, resident ephemeris → published observation | Owns simulation time. Camera tracking consumes the observation. A pending chunk leaves the last complete observation usable. |
| [Moving sky](../src/astro/sky.ts), [steady scene](../src/astro/scene.ts), `src/physics/` | Physical inputs, measurements and model parameters → directions, shapes, spectra, transfer and evolution | No canvas, field of view (FOV), pixel size, refresh rate, exposure, WebGPU resource or presentation policy. Object names may resolve data here. |
| [Lighting state](../src/render/state.ts) and packing | Physical records → calibrated source weights, versioned coefficients and GPU records | Keep physical normalization independent of view. Resolve model constants upstream of generic packing as models migrate. |
| [Frame](../src/render/frame.ts), [projection](../src/render/projection.ts), [tile pool](../src/render/starTiles.ts) | Observation, medium, residency and detector query → valid resources, candidate ranges, angular footprints and commands | CPU owns lifetimes, selection bounds and scheduling. No loop over all catalogue sources per frame. |
| [Sky map](../src/render/sky.ts), [scene](../src/render/scene.ts), [points](../src/render/points.ts) and WGSL | Packed data and query → compact work, transport, integrated linear light and coverage | GPU runs specialized numeric kernels. Dispatch by operation and layout. No catalogue-name branches, per-source JS callbacks, material graph traversal or fragment interpreter. |
| [Turns](../src/render/turns.ts) and [fade](../src/render/fade.ts) | Work that no frame waits for, and the time that the frames leave; the last picture and what has come since → portions after the frames, and a picture that changes without a jump | They decide when work is done and how its result comes on screen, never what it is. With nothing under way the picture is that of the display pass alone, bit for bit. |
| [Display](../src/render/display.ts) and [presentation](../src/app/runtime/presentation.ts) | Previous meter inputs, current light, observer calibration, gestures and callback times → eye state, canvas and cadence | Perceptual effects stay downstream of physical calibration. Changing cadence may change sample times. At equal physical time it cannot change the model. |

The existing solar and lunar paths have extra responsibilities for atmospheric lighting, occultation
and ground illumination. Preserve those dependencies during migration. A specialized kernel is
allowed when it implements the same observable over a declared domain. A genuinely new physical
operation starts with G0 and G1. A new catalogue entry alone never justifies a pass.

## 2. The observation operator

### Inputs and order

Use the [oracle conventions](observation.md#what-is-measured). S16 consists of 16 band means
from 380 to 780 nm, each 25 nm wide. For band `b` and physical instant `t` the sky supplies

```text
dμ_b(ω,t) = L_b(ω,t) dΩ + Σ_i F_ib(t) δ_ωi
Q_pb(t)   = ∫ K_pb(ω,t) dμ_b,transported(ω,t)
R_pb(t)   = Q_pb(t) / Ω_p
```

- `F` is spectral irradiance at the observer before local air (W m⁻² nm⁻¹). `L` is directional
  spectral radiance (W m⁻² sr⁻¹ nm⁻¹). Distance already entered the supplied irradiance.
  `Ω_p` is the full solid angle of the pixel, including its masked fraction.
- `K_pb` is the fraction reaching pixel `p` through the detector response, including the
  point spread function (PSF) and pixel aperture. Sum over an unbounded detector for unit response.
  Clipping removes light. A finite shutter integrates `Q` over its time response. An instantaneous
  renderer samples the defined instant. State which quantity the check compares.
- Order physical layers from far to near. For a simple absorbing and emitting layer evaluate
  `exp(−τ_b) × incoming + emission_b` along each ray before pixel averaging. Preserve the declared
  displacement, scattering, foreground and occultation order. Account for atmospheric transmission,
  emission and refraction once. A product of averaged masks needs its own approximation bound.
- The current `SkyScene` restricts screens to diffuse Galactic light, adds emission fields in front
  and carries steady points separately. Catalogue stars already include intervening extinction.
  Preserve those scopes. The oracle's wider domain does not imply support in the renderer.
- Keep three owners apart. An object owns its light field above the atmosphere, `L_TOA`. The place
  and the settings own the local medium `M`. A ray through `M` owns the transport: transmission,
  the radiance it adds along the path, refraction and dispersion. The eye receives only the result:
  `L_b = T_b(M, ray) · L_TOA,b + L_path,b(M, ray)`. For the Moon, everything that happens before the
  local air enters `L_TOA`. That covers the Earth's shadow on each point of the disc, multiplying the
  sunlight, and earthshine. The sum then crosses the observer's air once, as a whole.
- The medium of a place is spherically symmetric about the observer, so horizontally homogeneous
  along the whole ray. This is an assumption of the model. At 2° elevation a ray to the Moon crosses
  the troposphere over about 230 km ([lab/moon-colour](../lab/moon-colour/README.md), E3).
- Celestial geometry is not a source of the state of the observer's air. Where a body is says which
  ray to trace, never what the air on it is made of. The light that reaches the Moon through the
  Earth's limb in an eclipse belongs to `L_TOA`. So does the Earth seen from the Moon in earthshine.
  Neither belongs to the observer's medium ([lab/moon-colour](../lab/moon-colour/README.md)).
- Every source of atmospheric state (the defaults, URL parameters, any later data service or sensor)
  produces only `AtmosphereSettings`. The physics does not depend on where they came from.
- Convert to XYZ and scotopic V′ with band-integrated weights after spectral operations that
  require S16. Earlier contraction needs an equivalence bound. Keep S16 probes before contraction.
  Photopic Y integrated with `dΩ` is the compact-source check. Direct normal illuminance checks
  use `cos θ dΩ` as specified by `scene.discs`. Keep these integrals distinct.

### Point, disc and resolved field

A model declares its full angular support, coordinate frame, spectral calibration and one of two
authorities for brightness. For an absolutely calibrated field integrate its radiance to obtain
the unresolved weight. For a source calibrated by integrated flux, let `w_b` be its nonnegative
directional profile, including phase, limb and illuminated area. For the compact-source measure use

```text
Z_b = ∫_full physical disc w_b(ω) dΩ
L_b = F_b w_b / Z_b
```

Compute `Z` analytically, by bounded physical quadrature or from a validated table. Cache it by
shape, physical pose, illumination, model revision and relevant field epoch. An equivalent
factorization can share one integral across proportional bands. Exclude the viewport, projection,
detector resolution, exposure, local atmosphere and foreground masks from this key. Zero flux
gives zero light. Positive flux with zero support is an invalid model input. A genuine point
uses the delta term directly. Never normalize the cropped or visible portion back to full flux.

The detector chooses the cheapest representation proven valid for the footprint. A point
approximation must preserve the photocentre and integrated spectrum within budget. A resolved
kernel integrates the illuminated part of the footprint, including subpixel limb and terminator
coverage. Both use the declared optics. If two estimators overlap, their weights must sum to
one for the same source. Sweep the overlap in both directions. Until `a3a22c4` planets switched
kernels at a radius of 0.7 px. The scale survey keeps sampling both sides of that radius.

[surface.ts](../src/physics/surface.ts) integrates `Z`, the photocentre and the variance of each
planet's light over its unit disc once per lighting version. [surface.wgsl](../src/render/shaders/surface.wgsl)
integrates that surface against the point profile and the pixel at every radius. It replaced a
screen sum over the disc's bounding square. A change of FOV alone must produce zero normalization
evaluations. The projected radius, sample pattern and storage bound may change.

### Filtered spatial primitives

A surface definition supplies a stable model ID and seed, body-fixed coordinates, physical time
law, coefficient ranges, spatial scales and a rule for integrating unresolved structure. The
detector maps its pixel and optical support to that domain. The kernel consumes the footprint
or its local derivatives in model units. The physical field receives no camera controls.

1. Bound support conservatively, including motion, refraction, PSF wings, pixel area and shape.
   Reject disjoint work before field evaluation. Keep contributors to indirect light even when
   their images are off screen. A centre outside the frame does not exclude an intersecting limb.
2. Intersect the ray bundle with the actual surface. Use both footprint axes at grazing angles.
   Split or integrate partial coverage near a limb, pole, seam or terminator where linearization
   fails. Use a bounded fallback for singular derivatives.
3. Evaluate only resolvable bands of spatial frequency. Replace finer bands by their integrated
   effect, such as a known mean or filtered coefficients. Bound the residual after nonlinear
   shading. Zero-mean noise before a nonlinear operation need not preserve mean radiance.
4. Keep phase and seed stable under zoom, tile eviction, pass reordering and resolution changes.
   Blend filtered levels continuously. Physical evolution changes with model time. A change
   in integrated light invalidates the corresponding normalization and lighting consumers.

For M8 use an oblate, smooth Uranus to test the limb and body frame, Jupiter to test latitude
bands and a localized vortex, and solar granulation to test a multiscale emissive surface under
limb darkening. A 15 px Jupiter must incur zero evaluations of kilometre-scale detail. Check that
the large vortex survives reduction where resolvable. Preserve integrated solar irradiance for
flux-neutral granulation. Record the origin and limits of each coefficient set. Synthetic fixtures
test the operator and cannot establish the accuracy of a planet model.

Convective cells are the one primitive without a closed form under the profile. [surface.wgsl](../src/render/shaders/surface.wgsl)
sums them over twelve points, two octaves at most, and fades an octave as its cells shrink below the
profile. One search of 27 boxes serves the twelve points, without a branch or a table.
On an Iris Xe at 1080p the points pass takes 13 to 21 ms for a star 800 px across,
44 to 47 ms for one that fills the view, and under 1 ms without such a star.

## 3. Data, lifetime and packing

Each intermediate representation must name its producer, consumer, transformation, discarded
information, validity key, byte cost and why the producer cannot write the final layout directly.
Use packed arrays for populations, fixed records for bodies, flat coefficient ranges for fields and
compact GPU work lists. Choose SoA or AoS by measured access pattern.

### Current route and required changes

| Boundary | What survives or changes | Validity and migration constraint |
| --- | --- | --- |
| [Planet constants](../src/astro/bodies.ts) → `ObservedPlanet` | `radius` contains equatorial and polar km. `radiusKm` and `angularRadius` use the equatorial value. The observation includes airless ENU direction, distance, `toSun`, phase, magnitude, `enuToBody` and sub-observer latitude. | One physical observation. A spheroid requires both axes from the constants and the retarded body frame. A single observed radius cannot reconstruct flattening. |
| `ObservedPlanet` → `LightingState.planets` (`PointBody`) | `updateLighting` scales a colour template by magnitude and retains direction, angular radius and S16 irradiance. `shapeInto` reduces pose, flattening and illumination to the image of a unit disc with its integral, photocentre and variance. | `LightingState.version` changes on update. A zoom reads the same shape. |
| `PointBody` or `ObservedPoint` → WGSL `Body` | [writeBody](../src/render/bodies.ts) writes direction/radius at byte 0, S16 at 16, the disc's axes and inverse integral from 80, its body frame and illumination from 112, limb law and moments from 160, term range at 192, colour response at 208, cells at 224, stride 240 B. A steady point leaves its disc fields zero. Waves and spots are 32 B each in their own buffer. Steady directions go from ICRS to apparent airless ENU. | `Points.bodiesVersion` tracks lighting. `check:field` reads the layout back with sentinel records. Separate static coefficients from dynamic transforms when their upload rates differ. |
| Survey star → `Body` | [StarDiscs](../src/render/starDiscs.ts) takes a star out of the points once its radius passes 0.05 px, at most four in a view. Pixel and frame are computed in Float64, because a float32 direction is many screens off at a milliarcsecond. The angular radius follows from V and the colour temperature of the survey's Planck spectrum, the surface from [photosphere.ts](../src/physics/photosphere.ts). | `StarDiscs.version` grows with another set of stars. The disc's integral is renewed as its spots turn and its cells live. Its pattern is made up: only size, spectrum and flux are the star's. |
| Survey → GPU candidates | Current pool stores 9 floats per star. A group packs the start slot and count for up to 64 lanes. | Residency, tile revision and conservative selection bounds. A reused slot must invalidate consumers of its old content. Source identity must survive relocation. |
| `emit` → `Prepared` | 48 B per source in view. Projected centre, width, solid angle, XYZV flux below the atmosphere, scintillation amplitude and key, the eye's contrast, extent. Spectral detail is lost. | `Points.geometryVersion` advances when the sky, view, air, bodies, resident stars or options change. Kept otherwise. |
| `modulate` → `Instance` → draws | 32 B per instance. Centre, width, reach, scaled XYZV. Planets keep the index of their `Body`, which holds shape and detail. Points keep their place in `prepared`, since half-float sums depend on the order of the draw. | Written every frame from `Prepared` under the current clock, eye and exposure. |

For a new layout specify offsets, stride, padding, scalar precision, matrix orientation, units and
range limits on both host and shader sides. Test sentinel records including adjacent entries, an
asymmetric basis and distinct band values through a shader readback. The existing `Body` stride
and `Instance` stride are facts about this revision. Avoid adding planet-only data to every star.
Version incompatible layouts together with writers, bindings, readers and probes. Clamp indirect
work to initialized capacity or prove the bound before dispatch. Treat overflow, stale references
or a dropped visible contributor as a failed check. Exercise empty inputs and capacity boundaries.

### Publication protocol for reusable storage

1. The clock resolves a complete physical key from instant, site, Earth orientation and ephemeris
   revision. An unchanged key reuses the published observation. A missing chunk or superseded
   async result cannot advance its version or pair a new timestamp with old positions.
2. If M4 introduces `observeSkyInto`, fill private scratch storage first. Publish a complete
   snapshot and monotonically advancing generation together. A seek backwards advances the
   generation too. Record the consumed generation **by value**. Reusing slot A after A → B → A
   must never validate data derived from the first A.
3. Retain the owned-result semantics of public observation calls. A borrowed view is valid for
   its declared read interval. A longer-lived reader copies the required values or holds the
   slot until release. Two slots alone give no lifetime guarantee. Aliased vectors in lighting,
   cached sky maps and delayed UI readbacks need the same review as the top-level object.
4. Migrate identity checks in `RenderState.render`, `Display.changes`, [labels](../src/app/sky/labels.ts),
   [overlays](../src/app/sky/overlays.ts) and [finder](../src/app/objects/finder.ts) before enabling reuse.
   Audit [controls](../src/app/input/controls.ts) for asynchronous reads. Compare paused, running, seek,
   site change, delayed load and skipped-reader sequences with fresh immutable observations.
   Check tracking, labels, picking, exposure and HDR alongside CPU coordinates.

## 4. Invalidation and frame order

Keep the finite bitmask and topologically ordered `downstream` in [state.ts](../src/render/state.ts).
The current edges are `ATMOSPHERE → SKY_MAP, LIGHTING`, `SKY_MAP → LIGHTING`,
`LIGHTING → SCENE, ADAPT` and `SCENE, STARS, ADAPT → DISPLAY`. `LIGHTING` here schedules
consumers. `updateLighting` has a separate input key. Today [frame.ts](../src/render/frame.ts)
also forces `STARS` and calls `points.draw` and `display.present` on each rendered frame. `points.draw`
projects the sources again only when an input of their geometry changed.

A dirty bit requests consideration of a result. Recompute on first use, incompatible storage,
an expired input bound or a changed dependency that affects the result. Save the input versions
used to produce it. Publish a result version only once all required writes are ordered before its
readers. A skipped callback cannot consume an invalidation. Coalesce independent changes by union.
Keep the graph acyclic within a frame by naming previous-frame reads explicitly.

### Required effects of isolated events

Assume a warm frame, completed uploads, no outstanding map build and all other inputs fixed.
Each row defines allowable work. Verify both the changed result and zero executions in the last
column. Extra work needs a demonstrated dependency.

| Event | May change | Must reuse |
| --- | --- | --- |
| Physical instant advances or seeks | Observation, affected photometry, pose, transforms, direct sources, moving fields, visible work and dependent lighting. A discontinuity resets temporal history. | Static models, unchanged medium and resident assets |
| Site or Earth orientation changes | Topocentric state and dependants, local air and landscape only when their inputs change | Intrinsic catalogue data |
| Weather or eye height changes | Affected atmosphere tables, apparent rays, horizon, sky, illumination, transmission, visibility and meter | Airless ephemerides and intrinsic source calibration at fixed site |
| Refraction toggles | Apparent directions, clip bounds, coverage, visibility and dependent lighting | Airless state, existing refraction table and source normalization |
| Pan, tracking, FOV, viewport, DPR or internal scale | Selection, exposed tiles, projection, footprints, scene, masks, point geometry, affected meter and display. Resize targets only for changed dimensions. | Physical observation, source spectra, normalization and valid sky tiles |
| Seeing or instrument width changes | PSF, conservative reach, affected candidates, sampling and temporal amplitude where applicable | Physical shape, pose and flux |
| Survey tile arrives or leaves | Relevant residency, groups, brightness bound, instances and picking even with a still camera | Unrelated tiles, ephemerides and atmosphere |
| Landscape, sky map or background changes | Affected scene, mask, local visibility, ground lighting, meter and composition | Unaffected source geometry and intrinsic spectra |
| Exposure, eye threshold or local background alone changes | Perceptual visibility, amplitude, reach, storage scale and composition within conservative support | Astrometry, projection, physical light and geometric candidates |
| An object goes its own way through the sky, as a satellite does | The points, its own name on its own canvas, and how soon the next frame comes, but that only where the picture shows it | The other names, scene, masks, sky map, lighting and meter. Where it is not seen also the pace at rest |
| Scintillation clock alone advances | Modulation, threshold crossing, reach, compaction if needed, points and display | Physical time, star geometry, static transfer and disc normalization |
| Dither, output gamut or glare alone changes | Display and affected surface bindings | Physical buffers, geometry and meter |
| Flux-neutral surface detail changes | Affected footprint evaluations and their visible downstream results | Unrelated surfaces and global illumination if all lighting inputs are invariant |
| All clocks and inputs held, observer settled | Present cached result on demand | All physical, spatial, temporal and meter computations |

A pause freezes simulation time. Wall time still drives adaptation and scintillation, and the
presentation index drives dither. The narrow-field meter may keep evolving. A camera at rest
cannot freeze a changing sky. Bound approximate reuse against the last **computed** state so
successive small steps cannot accumulate unlimited drift. Current examples include lunar
photometry reused for less than 60 s at the same site and albedo, scene motion tested against
a quarter pixel and incremental sky-map updates. Test both sides of each bound.

### The sky has no memory

With the same time, place and settings, and the same data within reach, the sky is the same once all has
come, whatever the reader did before. What is fetched late may change *when* the sky is whole, and never
*what* is in it. So three questions are kept apart: whether an object exists (its data), whether it is worked
out (the time, the place, and whether it could be seen), and whether it is chosen (its card and what is drawn
over the sky). A search, a selection or an earlier time may not answer the first two.

The space station is held to it ([satellites.md](satellites.md), `tests/overhead.test.ts`,
`pnpm check:station`). Whatever is added to the sky and fetched on demand is to come with such a test. The
older parts that come on demand, such as the tiles of the stars, have not been examined for it yet.

### Who may wake the picture

A frame costs the same whoever has asked for it. So a reason to draw one needs the same scrutiny as a dirty
bit, and there are only these ([clock.ts](../src/app/runtime/clock.ts),
[stillness.ts](../src/app/runtime/stillness.ts)):

| Question | Who knows | If so |
| --- | --- | --- |
| Does a hand or a chosen object turn the view? | `motionUntil` of the controls, `turning` of the finder | Motion: every refresh of the display |
| Does one picture give way to the next? | `RenderState.fading` | Motion |
| Does anything go by more than a pixel in 1/30 s? | `sweeps`: the sky at its rate, and the swiftest of what goes its own way | Motion |
| Did a hand touch it in the last 10 s, is anything prepared, do stars come out? | `Stillness`, `preparing`, `stars.easing` | Rest: 30 a second |
| Can it be seen that something twinkles? | `RenderState.twinkles`, by the sources that do twinkle and no others | Rest |
| None of these | `Stillness.until` | The picture stays until something in it has gone a quarter pixel, and for 250 ms at most |

Nothing here may ask for an object by its name. What goes its own way is a list of places, lights and
bounds of speed ([movers.ts](../src/app/sky/movers.ts)). `swiftest` takes the fastest of those that the picture
shows (`RenderState.shows`: over the ground, within the image, and brighter than one step of the display for
the eye as it is adapted), with the one the view goes with and the one that wears a ring whatever their light.
Another satellite is another entry of that list. ESLint refuses the name of one in these files, and
`pnpm check:awake` counts the frames, the names written and the scenes drawn by where a satellite is.

An object that is above the horizon has asked for nothing yet. Until January 2027 that alone was a reason
here: the space station drew every refresh and all names anew behind the back of the observer and by day.

### The way to the first frame

Nothing here waits for a step whose result it does not read:

- The page itself asks for the adapter, the manifests, the catalogue and the planets' decade ([sky.astro](../src/pages/sky.astro)),
  and names the app's scripts, so that they arrive beside the page's own.
- The device needs no data. The loss of the device is followed from the moment it exists.
- The tables of the place need two programs and the physics of the place. They are made while the other programs are compiled.
- The programs that the first frame is not drawn with are compiled after the others. Whoever needs one sooner has it
  at once. A view that opens magnified is metered, and waits for all of them.

No step may change the first picture to be earlier. `pnpm bench:start` measures the way.

### Frame transaction

1. Latch one observation, current assets, observer options and query. Determine target generation,
   geometry bounds and dirty closure. Fill holes in the live map before drawing. Build the next map
   from one snapshot, finish newly exposed tiles and required lighting before swapping. A reset
   must supersede incompatible pending work.
2. Update current source uniforms. [Adaptation](../src/render/shaders/adapt.wgsl) reads what the
   [meter](../src/render/shaders/meter.wgsl) left of the previous frame, plus current lighting
   inputs. A missing history after startup or reset needs a defined initialization path. The meter
   runs after the drawing, on the frame in hand and with **its** storage units: the white of each
   place belongs to the frame it is applied to. Never interpret a recycled target as the last frame.
3. Refresh the scene and mask together where required. Preserve the current mask convention
   of sky visibility and separate absolute lunar XYZ. The CSS floor of the solar and lunar diameters is a display
   convention, at every height, and so is the place of the larger disc near the skyline: its limbs touch it when
   the body's do (`discLift`). Use the physical radius and place for illumination, photometry and physical geometry
   tests, and the `DrawnDisc` of the frame for what is drawn on a disc, beside it or chosen by it.
4. Produce or reuse point geometry, update modulation, apply coverage and draw. Compose using
   the units below. Submit once for the ordinary frame. Independent preparation work must be
   counted separately. Never wait on readback to encode the next frame.

| Current storage | Decode for a physical comparison |
| --- | --- |
| `hdr` | Divide XYZV by the *stored scene* exposure `adaptation[13]`. A cached scene can predate the current eye state. |
| `points` | Divide raw XYZV by the writing frame's `adaptation[0] × pointsScale(exposure, radianceBound)`. [inspect.readScene](../src/render/inspect.ts) already removes `pointsScale`. Remove exposure once more for that API. |
| `mask`, `lunar XYZ` | Coverage, and absolute lunar XYZ in a target made with the first view of a disc. Do not divide by scene exposure or apply coverage twice. |

Capture texture, generation, scale and meter state from the same frame. A cached points target
must retain its own decoding metadata if exposure can change before redraw. Verify every reader
including the next adaptation pass, display and inspection. A clamped or underflowed signal cannot
be recovered by dividing out scale. Probe bright overlaps, faint profiles and rapid exposure steps.

### M3 split inside the points path

Cache candidate geometry → prepared instances → temporal modulation → points as logical stages.
They need no separate GPU passes. Cache direction, projection, pixel solid angle, geometric PSF
parameters, transmitted base flux, stable seed and modulation parameters. Include all physical,
projection, medium, residency and optics dependencies in the corresponding keys.

`emit` prepares every source whose largest sprite could reach the view and rejects none for being
faint. `modulate` applies scintillation, eye visibility, exposure, reach and storage to that set on
every frame. Caching the survivors of a dim frame would lose stars on the next bright frame. Retain a
conservative superset over the supported amplitude and exposure range. Recompute the dependent
threshold, taper, normalization of the truncated PSF and draw count when needed. Invalidate a
bound before leaving its proven range. Exercise faint stars crossing a threshold, wings entering
at the edge, a tile moving slots and a change of sky background with fixed geometry. A settled
paused sequence must show zero repeated projections and geometric culls after warm-up.

## 5. Physical acceptance

Use the same epoch, orientation, medium, aperture, angular PSF, shutter, observer and source
realization on both sides. Disable eye rejection (`eye=0`), freeze temporal noise and read linear
light before glare, adaptation effects, tone mapping and dither. Isolate a source or subtract the
same background in linear units. For absorption compare the missing light. Record masks and the
integration aperture. A cropped fixture compares to an equally cropped oracle.

For pixel angular pitch `h` compare `R_2h` against `D₂(R_h)` at fixed sky coverage. For nested
grids `D₂` sums the four fine `Q` values and divides by the coarse solid angle. For different
projections integrate spherical cell overlaps on the common domain. Count missing support as
error. Use local solid angles, including off axis. The production point path has a 1.6 px minimum
FWHM. It changes the effective angular PSF under resizing. For this test hold the effective optics
fixed above that floor or use a controlled linear probe with matched optics. Separately check the
production floor against its own reference on each grid.

| Proposed limit for new representations | Measurement over the fixture set |
| --- | --- |
| Integrated Y error ≤ 0.5% | Worst relative difference of `Σ_p Y_p Ω_p` from an independent integral |
| Integrated S16 error ≤ 1% per significant band | Worst per-band difference of `Σ_p Q_pb` relative to its reference before XYZV conversion |
| Scale consistency ≤ 1% | `Σ_p abs(Y_coarse − D₂(Y_fine)) Ω_p / Σ_p abs(D₂(Y_fine)) Ω_p` |
| Reprojection error ≤ 1% | Same normalized L1 on the common angular grid |
| Photocentre drift ≤ 0.05 px | Euclidean distance between `Σ_p x_p Y_p Ω_p / Σ_p Y_p Ω_p` and the reference centroid in the comparison grid |
| Boundary error ≤ 0.25 px | Worst normal distance of half-coverage contour from projected physical limb, measured on coverage alone |
| Unintended point/disc jump ≤ 0.5% | Worst change of integrated Y across the switch after removing the oracle's physical change, relative to the reference flux |
| Repeatable field, zero NaN or infinity | Identical samples for fixed seed, model coordinates, time, arithmetic and backend. Test GPU reductions separately within their numeric budget. |

For each relative limit `r` define an absolute allowance `a` in the same units as the numerator
before testing. Bound error by `max(a, r × abs(reference))`. Below `a/r` use the absolute branch,
report it separately and omit undefined centroids for dark fixtures. Derive `a` from reference
convergence and storage precision in M0/M1. A missing allowance or unconverged reference leaves
that claim open. Keep independent absolute and spread checks. For example `display.point.flux`
already limits Y spread to 0.3% and chromaticity spread to 0.2%, while `observation.beam`
checks absolute agreement in all four channels. Passing one does not imply passing the other.

**Minimum witnesses.** Include a uniform disc with analytic area, a Lambert sphere at full,
quarter and thin crescent phases, an oblate silhouette, an asymmetric spot, one narrow spectral
feature, an occulted source and a dark control. Sweep radii below, at and above 0.7 px through
frame-filling discs, subpixel centres and corners, field centre and edge, horizon, seams, pole,
rotation, zoom in both directions and rectilinear through wide projections. Compare with independent
Float64 integration refined until its error is bounded. Include a deliberately wrong gain, shifted
limb and unfiltered fine band to demonstrate that the relevant tests fail.

## 6. Work and memory

At fixed target dimensions, medium and pass set, test the following cost hypothesis per frame.

```text
T ≈ T₀ + a N_candidates + b N_visible + c P_covered + d W_resolved
```

Count candidate **records** entering geometric rejection, surviving visible records, evaluated
pixel-source pairs including overdraw, and evaluated spatial terms or quadrature samples by level.
Record selected tiles and groups, lanes dispatched, rejected and emitted counts, normalization
calls and samples, projection calls, draw counts and bytes transferred separately. Distinguish
actual counters from upper bounds such as bounding-square pixels. Fit or compare like kernels
only. A constant full-screen cost can hide unwanted work in a small object.

| Controlled perturbation | Expected counterexample to reject |
| --- | --- |
| Multiply off-view catalogue population by 10, keep intersecting tiles fixed | More GPU candidate work, uploads for invisible sources or a full-catalogue CPU scan. Report index build, residency and query time separately. |
| Increase potential spatial resolution 100× at fixed apparent size and optics | More evaluated detail below the footprint cutoff or altered low-frequency content |
| Double fully visible disc diameter at fixed active frequencies | Interior work above 4× after separating constant setup and perimeter work. With extra resolved frequencies, report samples per covered pixel by level. |
| Move support entirely outside the viewport | Any direct surface evaluations. Maintain separate counters for lighting, scattering and occultation with visible consequences. |
| Freeze time, then freeze the camera, then vary exposure only | Repeated ephemerides or photometry, geometric work after settling, then any exposure-triggered geometry rebuild |
| Add a model using existing primitives outside all relevant support | An extra pass, pipeline variant, draw, field evaluation or repeatable steady-frame regression |

### Resource ownership

- Allocate pipelines, layouts and reusable groups at initialization or a declared configuration
  transition. Keep persistent buffers and textures under the owning module. Rebind only affected
  views. At resize retire old targets after their last use. Track in-flight overlap in peak memory.
  A stale load must never replace a newer request. Device loss invalidates every device resource.
- Use ranged uploads when the changed region is known. Avoid copies between equivalent layouts.
  Prefer compact indirect work where it reduces measured cost. Track steady, peak, transient and
  retained bytes by owner, buffer or texture format, dimensions, mip levels, layers and samples.
  Separate allocated logical bytes, queue uploads, estimated pass traffic and hardware measurements.
- A new intermediate needs its producer, readers, lifetime, bytes read and written, work avoided
  and a measured comparison. No full-screen target per planet. FP16, packing and pass fusion
  require precision and timing evidence including lost reuse, overdraw, divergence and register
  pressure where observable. Preserve a separately cached pass when fusion increases total cost.
- No synchronous CPU wait for GPU results in the frame path. Use bounded asynchronous staging
  for diagnostics. Keep instrumentation out of production and measure its overhead separately.

For one uncompressed 1920 × 1080 level, nominal bytes equal `width × height × bytesPerTexel`.
At 60 Hz one write per frame costs the following, before padding, caching or compression.

| Format | MiB | MiB/s |
| --- | ---: | ---: |
| r16float | 3.96 | 237 |
| rgba8 | 7.91 | 475 |
| rgba16float | 15.82 | 949 |
| rgba32float | 31.64 | 1,898 |

The current `hdr`, `points` (`rgba16float`) and `mask` (`r16float`) targets together occupy 35.60 MiB at that
size, and 51.42 MiB once a view has needed the lunar XYZ. Reading two `rgba16float`
targets and writing a third each frame implies 2.99 GB/s of nominal traffic. Account for
actual pass frequency, including reuse. These estimates do not measure VRAM residency or bus load.

## 7. Performance budgets

**Proposed reference profile.** Intel Iris Xe, Chrome, hardware WebGPU, 1920 × 1080 physical
render target, DPR 1, internal scale 1, 60 Hz. Apply frame budgets to warm, resident scenes.
Report cold start, place and atmosphere builds, asset streaming, resize and recovery spikes
separately. Include normal moving-sky updates in running scenes. Report each scene individually.

| Metric | Target | Limit |
| --- | ---: | ---: |
| GPU frame P50 | ≤ 5 ms | 8 ms |
| GPU frame P95 | ≤ 8 ms | 12 ms |
| GPU frame P99 | ≤ 12 ms | 16 ms |
| CPU render P95 | ≤ 1 ms | 2 ms |
| CPU whole callback P95 | ≤ 2 ms | 4 ms |
| Motion presentations per second at 60 Hz | 60 | ≥ 55 |
| Missed refresh intervals in motion | ≤ 1% | 5% |
| Application-owned steady allocations | 0 B/frame | Attribute and minimize residuals under the scene ceilings below |
| Synchronous GPU waits and pipeline compilations during motion | 0 | 0 |
| New steady-frame GPU resources | 0 | Only unavoidable WebGPU frame objects such as command encoders, passes, canvas views and command buffers |

Initial P50 allocation in ms is 1.20 for atmosphere and sky-map updates, 1.40 for scene and
landscape, 0.35 for culling, 0.60 for compact sources, 0.65 for resolved bodies, 0.25 for
adaptation and 0.55 for display. Total allocation is 5.00 ms. Attribute fused work once and
report inseparable categories together. Revise the split after M0. Measure the complete frame
independently of pass medians.

| [Allocation scenario](../checks/alloc.mts) | Existing check ceiling, B/frame | Proposed goal, B/frame |
| --- | ---: | ---: |
| paused | 3,000 | 2,000 |
| running | 30,000 | 5,000 |
| day | 36,000 | 10,000 |
| panning | 11,000 | 3,000 |

The existing check samples the JS heap at 1280 × 720 and divides by animation callbacks. Keep
this series comparable. Separate unavoidable API objects from application allocations. A sampled
heap result alone cannot establish zero allocations. In adaptive runs also report bytes per
rendered frame and per second.

## 8. Measurement protocol

### Baseline and comparison

1. **M0.** Archive the revision and any working-tree patch, freeze hash, data versions, browser
   build and flags, OS, adapter, backend, driver, power mode, refresh, surface format, DPR, actual
   dimensions, scene URLs, motion trace, clocks, seeds, warm-up and sample windows. Run
   `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm check:site`, `pnpm check:gpu`,
   `pnpm check:oracle`, `pnpm check:physics` and `pnpm check:landscape`. Record existing failures
   by fixture and magnitude. Run individual checks if a chained command stops early.
2. On A, preserve any prior recording before `pnpm check:invariants --record`. Archive
   [the reference directory](../checks/invariants.mts) under the revision and GPU identity.
   Run `pnpm check:invariants` against it on B. Compare scene, mask, points, 8 × 8 sums,
   centroids, adaptation, page output and catalogue interactions. Never regenerate A from B.
   If a model deliberately changes, isolate affected fixtures and compare them to their new
   independent reference. Retain A for every unaffected observable.
3. Measure `pnpm bench`, `pnpm bench:runtime` and `pnpm check:alloc`. Preserve raw output per
   run before the next command can overwrite it. Cover all [capture scenes](../checks/scenes.mts),
   both atlas views, the [benchmark trio](../checks/bench.mts) (day landscape, wide night,
   running sunset), Venus, Sirius, the four allocation cases and the changed model's witnesses.
   The current benchmark alone covers only the trio. Record unavailable metrics explicitly and
   backfill them on the same baseline under M1 instrumentation.
4. **Native.** Set `presentation=native`, verify scale 1 and equal dimensions, optics, scene,
   labels, assets and trajectory. Replay the same physical instants for dynamic comparisons.
   Warm pipelines and settle residency before timing. Separate fixed-view, pan, zoom, running
   time and seek windows. Include at least one complete incremental map cycle where applicable.
5. **Adaptive.** Set `presentation=adaptive`. Replay rest → drag → sustained pan → pinch or wheel
   zoom → release → rest. Log callbacks, submissions, actual sizes and missed deadlines. The size stays
   native throughout. Check the 225 ms gesture tail in [controls](../src/app/input/controls.ts) and the motion
   and idle cadence in [presentation tests](../tests/presentation.test.ts). Fewer presentations provide
   no evidence of a faster native kernel.
6. **A/B/A.** Run baseline, candidate and restored baseline on the same machine, with matched
   builds and capture settings. Repeat independent triplets and retain both A samples. Use
   `pnpm bench:points <revision>` only to isolate ABI-compatible shader changes. It substitutes
   shaders in both orders within one app. Compare complete builds with `pnpm bench:ab <checkout>`
   for scheduling, layout or cross-module changes. SwiftShader can exercise correctness but cannot certify the Xe profile.

### Instrumentation and decision rule

Extend [GpuTimer](../src/render/timer.ts), [DEV reporting](../src/app/runtime/debug.ts) and the existing
bench harness. Today the timer aggregates by pass label, and `frameInterval` is callback timing.
Neither supplies the distribution of complete GPU frames.

- Assign a frame ID before encoding. Pair first pass start and final pass end within that frame
  before aggregation. Include intervening GPU gaps. Identify commands or separate submissions
  outside that span. If a required boundary is missing, report incomplete coverage. Count query
  capacity overflow, unsupported timestamps, busy staging, discarded samples and device errors.
  Drain pending samples after the window. Missing timestamps mean unavailable GPU evidence.
- Measure CPU render around `RenderState.render` and total callback time from entry through UI
  and labels. Record skipped callbacks separately. Preserve the existing `cpuRender` boundary
  in legacy series since the current measurement also covers asset demand. Report raw intervals
  before simulation `dt` clamping. For a fixed 60 Hz motion trace count missed slots as
  `Σ max(0, round(Δt / period) − 1)` per consecutive presentation pair, divided by total elapsed
  slots. Separate deliberate idle skips. Identify submission-based estimates when compositor
  presentation timestamps are unavailable.
- Retain per-frame causes, versions, pass labels, counters, sample validity and timings. Collect
  intrusive GPU counters separately from timing using identical inputs. Report P50/P95/P99,
  sample counts, tail coverage and timing precision. Predeclare window lengths, repetitions,
  primary statistic, acceptable A drift and exclusions before evaluating B.
- Proposed comparison for lower-is-better cost `m` uses the paired change
  `δ = m(B) / mean(m(A₁), m(A₂)) − 1`. Compute a 95% confidence interval for the median change by
  resampling independent triplets, keeping frames within runs together. For zero baseline work
  use absolute counts. Reject unstable triplets under the declared drift rule and report them.
  If the interval cannot resolve the decision, collect more evidence or report inconclusive.
- To claim an optimization require an upper confidence bound ≤ −5% in the target scenario **or**
  demonstrate reduced asymptotic work, allocation or operation counts at equal output. Label a
  work reduction as such when elapsed-time improvement is unresolved. For ordinary scenes require
  an upper bound ≤ +3% per declared regression metric. Document any exception with its measured
  cost, beneficiary and rationale. Never average away a failing scene. A relative improvement
  and compliance with the absolute profile are separate results.

### Verification coverage

The [M0](m0.md) and [M2–M10](m10.md) records describe the implemented subset, commands, mutation
controls and remaining gaps. The table specifies the full evidence required at each stage. Extend an existing
probe where it already supplies the observation. Store raw evidence alongside the bench artifacts.

| Check | Required evidence | First use |
| --- | --- | --- |
| `invalidation.mts` | One input change per row of section 4, repeated no-op frames, combined causes, pending map swap, delayed tiles and generation reuse. Compare with an uncached recomputation at identical history. | M1, M3, M4 |
| `resource-budget.mts` | Resource ledger, creation, destruction, binding churn, upload ranges, peak bytes and nominal traffic during steady, resize and replacement sequences | M1, M9 |
| `frame-budget.mts` | Complete frame spans, CPU scopes, missed intervals, native/adaptive traces and query coverage | M1 |
| `work-scaling.mts` | Paired counters and timings for each perturbation in section 6, including invisible and clipped objects | M1 onward |
| `scale-consistency.mts` | Linear, solid-angle-weighted reductions, flux, centroid, boundary and reprojection sweeps across representation switches | M2, M5, M6 |
| `field-oracle.mts` | Independent Float64 quadrature, convergence, S16 residuals, deterministic seeds, seams, grazing footprints and analytic controls | M7, M8 |

## 9. Acceptance

For each mechanism record the observable IDs, valid domain, rejected alternatives, input versions,
affected resources, baseline and candidate revisions, reproduction commands, worst fixture,
timing intervals, work and memory deltas, and the code removed. Mark each gate passed, failed,
inconclusive or inapplicable with a reason. A missing measurement cannot count as a pass.

| Gate | Evidence for production use |
| --- | --- |
| G0 · Semantics | Quantity, domain, units, coordinate and time conventions, exclusions, error budget and validity key |
| G1 · Oracle | Independent analytic, numerical or measured reference with uncertainty and a failing negative control |
| G2 · Correctness | Relevant frozen observables, numeric range and edge cases pass. Isolate and resolve any baseline failure affecting the claim. |
| G3 · Scale | Native multi-resolution, subpixel, transition and projection comparisons pass in the claimed domain |
| G4 · Performance | Reproducible A/B/A report under section 8, with the optimization rule applied to optimization claims |
| G5 · Memory | Peak and steady bytes, allocations and transfers accounted for. Measured benefit justifies any increase. |
| G6 · Causality | Required updates occur and forbidden work counters stay zero under isolated changes |
| G7 · Extensibility | At least two distinct models exercise a claimed general primitive without object-specific renderer branches |
| G8 · Reduction | Remove the superseded production path, adapters, switches, obsolete buffers and bindings at cutover. Independent test references may remain. |
| G9 · Regression | Unaffected scenes, time evolution, display, catalogue interactions and ordinary performance meet their checks |

## 10. Migration sequence

Keep each experiment reversible until its gates pass. A failed candidate stays outside the default
path. Restore the last accepted implementation on regression. Remove duplicate production paths
with each successful migration. M10 audits the result across modules. The [record](m10.md) gives the
outcome of each stage, including the targets that were missed.

| Stage | Change | Exit evidence |
| --- | --- | --- |
| M0 | Capture unchanged scenes, physics, interaction and cost | Archived replay manifest, reference artifacts and known failures |
| M1 | Add cause, work, resource and complete-frame instrumentation | Reproduce A, demonstrate zero and nonzero controls, quantify probe overhead and fill gaps in M0 |
| M2 | Replace screen-summed disc normalization for the current model | No square reduction or normalization on zoom. Absolute beam, flux, offset, clipping and crescent checks pass. |
| M3 | Split point geometry from temporal and perceptual work | Paused projection counts drop to zero while scintillation, threshold crossings and display continue correctly |
| M4 | Remove redundant conversions and hot allocations | Generation and ownership tests pass. Report allocation and CPU differences in all four scenarios. |
| M5 | Make angular measure, support and detector inputs explicit at production boundaries | Unit, frame, packing and spectral probes agree with the independent observer |
| M6 | Apply one observation operator across point and disc kernels | Bidirectional zoom and resampling preserve flux, photocentre, colour and shape within the declared domain |
| M7 | Add filtered spatial primitives | Field oracle converges and work tracks resolved frequency bands |
| M8 | Exercise Uranus, Jupiter and solar granulation | Three physical fixtures, shared operations, no per-object pass and no invisible detail work |
| M9 | Evaluate bandwidth, fusion, packing and precision separately | Retain only variants justified by G2–G6 and G9 with identical physical inputs |
| M10 | Audit remaining production paths and evidence | Delete obsolete representations, rerun the full matrix and publish residual limits and reproducible comparisons |

The final comparison holds the observer, detector and visible information fixed while increasing
catalogue size and potential model detail. Explain remaining cost changes through measured data
access, residency or additional observable structure. Unexplained growth remains an open result.
