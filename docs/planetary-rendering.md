# Physical planetary rendering

## View-driven resource loading

The wide sky requests no planetary textures, DEM JSON or SPICE kernels. Unresolved
planets use the analytic point-source estimate; only the Moon keeps its small GPU
aperture for sky illumination. Detail is requested for visible discs, using their
projected radius in framebuffer pixels: 6 px enables a 256-wide appearance map,
48 px upgrades to 1024, and 160 px upgrades to 2048 and physical fields. Upgrades
retain the previous map until decoding succeeds, with at most two concurrent
texture/field downloads. Moving away or zooming out cancels unnecessary requests;
unused appearance textures are released after 20 seconds.

SPICE kernels are requested only when a visible body reaches the 48 px tier. The
analytic ephemeris remains available while loading or offline. Planet maps are
Solar System Scope CC BY 4.0 visual references, applied to display composition in
body-fixed coordinates. Their RGB values never become physical reflectance or a
surface material on a gas giant. `pnpm planetary:textures` rebuilds the local maps.

The service worker preloads the application core, excluding `planetary/` and
`textures/`. Detail assets are cached on first successful use in the current app
version. Offline readiness describes the core; previously visited planet details
remain available, and unseen maps gracefully fall back to the physical prior.

The object panel offers **Center view**, **Zoom to object** for Solar System
bodies, and **Wide view** while magnified. Zoom frames the complete angular
aperture, including atmospheric extent and rings, inside 45% of the shorter
viewport dimension. Wheel and keyboard zoom preserve tracking; panning releases
it. The minimum camera FOV is 0.0001 degrees and telemetry uses arcminutes or
arcseconds at small scales. Celestial positions and the camera share the observer
origin; the landscape carries the eye-height offset.

GPU observer occultation uses blocker coordinates relative to the observer to
preserve Earth/horizon precision at planetary distances. Solar shadow queries use
body-relative coordinates. HG scattering compares photon propagation directions:
the ray toward the Sun has the opposite sign to incident photon travel.

The planetary engine models geometry and physical fields independently of the
display. A `PlanetAsset` contains reference radii in metres, optional DEM with an
explicit datum, spectral reflectance and BRDF coefficients, atmospheric layers,
time-dependent optical-depth fields, rings and provenance. A discriminated union
prevents volumetric planets from acquiring a surface material. Runtime validation
also enforces that rule for imported JSON.

`RasterField` declares its semantic, units, wavelength bands, latitude convention,
longitude direction, central meridian, row direction and data provenance. Observed
radiance, radar reflectivity, colour previews and physical reflectance are distinct
inputs. A one-band reflectance field is absolute grey reflectance. Unmeasured
spectral bands use the declared material prior; near-IR or UV values are not silently
extrapolated across the visible range.

## Module boundaries

The executable accuracy checks, numerical tolerances and supported-model limits
are recorded in [Planetary validation and limits](planetary-validation.md).

| Module | Responsibility |
| --- | --- |
| `planetary/types`, `fields`, `validation` | Physical contracts, dimensions, semantics, immutable spectra, mapping |
| `planetary/spice`, `world` | SPK state, velocities, PCK body frames, LSK time and small world-state matrices |
| `planetary/geometry`, `brdf`, `media`, `rings`, `transport` | Float64 CPU reference integrators and body-independent protocols |
| `planetary/data`, `resources` | Numeric TIFF, FITS, PDS/raw ingestion, explicit conversion and resource manifests |
| `planetary/catalog` | Composition of Moon, Mercury, Mars, Earth, Venus and four volumetric giants; data-product registry |
| `scene/planetaryFields`, `planetaryUniforms`, `planetaryPasses` | GPU field upload, min/max hierarchy, specialized programs and intermediate fields |
| `scene/planetaryBodies` | Small world-state updates, LOD/cache policy, draw scheduling and lifetime |
| `scene/gpuOptics` | Spectral PSF generation and GPU normalization |
| `planetary/observations` | Sensor filters, integrated flux, limb profiles, spatial error and phase-curve validation |

The ray integrators have no Mars/Jupiter shader branches. Bodies are assembled
from intersectables, radiance materials and participating media. Surface material
evaluation returns spectral radiance in W m⁻² sr⁻¹ nm⁻¹ from incident spectral
irradiance. Surface BRDFs include Lambert, Hapke with opposition surge and slope
shadowing, reciprocal RossThick/LiSparse and a wind-dependent Fresnel ocean model.

## CPU and GPU execution

CPU work consists of ephemerides, UTC/TDB conversion, frame selection, dataset
decoding, resource allocation, scalar LOD decisions and pass scheduling. The CPU
reference integrators are used by tests and explicit scientific diagnostics;
they are not used to shade the displayed planetary pixels.

```mermaid
flowchart TD
    CPU[SPK + PCK + LSK + physical assets] --> State[Small world-state constants]
    State --> Hierarchy[GPU DEM min/max hierarchy]
    State --> Optical[GPU transmission and scattering fields]
    Hierarchy --> Rays[GPU primary rays and terrain intersection]
    Optical --> Rays
    Rays --> Sun[Finite solar-disc shadow rays]
    Sun --> RTE[BRDF + layered volume + ring transfer]
    RTE --> Spectrum[3 RGBA32F spectral fields + coverage]
    Spectrum --> Reduction[GPU aperture flux reduction]
    Reduction --> Point[Point-source optical PSF]
    Spectrum --> Disc[Resolved disc and foreground atmosphere]
    Point --> CIE[CIE XYZ]
    Disc --> CIE
    CIE --> Display[GPU adaptation and display transfer]
```

The current application backend is WebGL2. Fragment passes and multiple render
targets keep all intermediate radiance on the GPU. Programs are specialized by
physical components and material class, not planet name. Body-level frustum
classification remains on the CPU because the scene contains a few objects.
There is no production readback loop. `inspect()` and the lab's sky-meter readback
are explicit diagnostics only.

The spectral aperture contains all 12 samples plus separate coverage. Point-source
flux comes from a GPU reduction of that same aperture. Zooming does not normalize a
disc to an empirical magnitude, and changing observer distance applies the actual
solid angle. The resolved body, point source and Moon's illumination of the sky
share the same GPU radiance/flux field. Exposure is a display operation.

Solar irradiance uses the actual Sun–body distance. `solarIrradiance()` exposes the
1361 W/m² bolometric sanity check at 1 AU; visible transport uses the 12-band
ASTM ETR spectrum. Uniform solid-angle solar-disc quadrature retains penumbrae,
including at Neptune where subtraction of nearly equal float32 cosines would
otherwise collapse the source into a point.

Atmospheric transmission and multiple-scattering fields are cached independently
of camera motion. Multiple scattering uses finite-order, azimuth-averaged discrete
ordinate source iteration and a local spherical transport closure. The visible
ray still integrates local layer coefficients and cloud-state samples. The GPU
compiler supports four atmospheric layers and one dynamic cloud layer; importing
more fails explicitly. This closure is an approximation to full 3D multiple
scattering, not a claim of an exact global RTE solution.

Rings use irregular radial samples of normal optical depth, interpolated on the
GPU. Solar, observer and planet-shadow rays use slant depth and Beer–Lambert
transmission. Finite thickness bounds grazing paths. Earthshine is computed as
projected reflector patches followed by GPU reduction; the current Earth-reflector
prior is uniform albedo 0.3 and is labelled an approximation.

LOD changes aperture resolution, use of terrain and integration cost. Far bodies
use cached radiance fields. Near rays start at the actual observer; distant rays
are recentered in body units to avoid float32 cancellation. Surface maps keep their
body-fixed orientation while the local sky rotates.

DEM geometry is radial: `radius = datum.radiusMeters + height`, including on an
oblate reference body. It is not height along a geodetic ellipsoid normal. Global
min/max bounds define a conservative spherical envelope; a constant DEM uses an
analytic sphere intersection. Variable DEM intersections still use fixed sampling
and bisection and can miss narrow ridges or tangencies. The GPU hierarchy supplies
global extrema; tile-local footprint rejection is not used as a conservative proof.
The CPU and GPU apertures include DEM extrema, atmospheric extent and rings.

GPU optical fields have wavelength-dependent diffraction width, seeing and
aberration, with an effective Moffat profile and illustrative support-vane wings.
Each spectral kernel is normalized by GPU reduction before convolution of point
sources and CIE integration. These are effective instrument profiles, not a pupil
FFT or calibrated sensor bloom model. Resolved bodies currently retain the
aperture sampling filter rather than a full scene-wide spectral PSF convolution.

## SPICE coverage and precision

The browser loads bundled DE432s, PCK00011 and NAIF0012 when a visible planetary
disc reaches the medium detail tier.
The reader supports DAF SPK types 2 and 3 in J2000, kernel priority, Chebyshev
velocities and chained centers. Unsupported SPK types/frames fail. State sampling
iterates light time; body orientation includes text-PCK nutation terms.

DE432s supplies approximately 1950–2050 coverage. Mars and giant-system barycenters
are used where planet centers are absent; world-state assumptions identify this.
Outside kernel/LSK coverage the existing Astronomy Engine provider remains
available. UTC dates cannot represent leap-second instants. The TT–TDB periodic
conversion, terrestrial rotation and text-PCK lunar orientation are explicit
approximations; high-precision binary lunar libration, stellar aberration and IERS
Earth-orientation corrections are not supplied by this reader.

LSK constants are read from the loaded data sections; the periodic correction is
iterated in TDB. Text PCK phase polynomials support degrees 1 through 3. Coverage
failures are distinguished from malformed kernels and unsupported types/frames:
only coverage failures select the analytic fallback, including emission epochs
outside coverage after light-time correction.

## Importing calibrated fields

The project includes the original kernels and native-resolution LOLA LDEM_4 height
field, with [attribution and mapping details](../public/planetary/NOTICE.md).
Other planets start from labelled, spatially uniform reference optical parameters.
No fictional or enhanced-colour map is installed as a scientific material.

```powershell
pnpm.cmd planetary:import tools/planetary-moon.recipe.json
```

The import recipe declares numeric layout, bit depth/byte order, scale/offset,
mapping, datum, semantic, unit and provenance. `scale=0.5`, `offset=0` converts LOLA
digital numbers into height; the radius belongs in `datum`, not sample offset.
An optional resolution performs explicit area resampling and records it in
provenance. Input SHA-256 is preserved. Register the generated field-array JSON
in `public/planetary/resources.json`, keyed by body name, for automatic loading.

```ts
import { attachField, PLANET_ASSETS, validateCloudState } from '@engine/planetary';

const mars = attachField(PLANET_ASSETS.Mars!, calibratedTesReflectance);
scene.setPlanetaryAsset(mars);

const state = validateCloudState({
  epochs: opalRetrievedEpochs, // actual TDB epochs + retrieved optical depth
  interpolation: 'linear',
  angularVelocityRadiansPerSecond: measuredAdvection,
  provenance: retrievalProvenance,
});
```

Numeric TIFF supports uncompressed strips with integer/IEEE samples. FITS supports
primary/IMAGE HDUs, BSCALE/BZERO and band-major arrays. PDS/raw requires explicit
layout. Compressed GeoTIFF, EXR, NetCDF and HDF products must be decoded by an
appropriate scientific tool before this canonical import step. Missing values
require an explicit mask/inpainting step and are rejected rather than becoming
silent dark pixels.

MCD43 fields store 12 × (f_iso, f_vol, f_geo) ordered parameters; ocean coverage is a
separate mask. Mars chroma is normalized against TES energy using `normalizeChroma`.
Magellan data can drive Venus's hidden geometry, not visible albedo. OPAL/Akatsuki
radiance constrains a cloud retrieval; `retrieveCloudDepth` provides a restricted
single-scattering inversion with recorded original geometry and rejects out-of-range
observations. It is not a unique multiple-parameter inversion of all OPAL filters.

`importRingProfile` accepts calibrated radius/normal-depth profiles and their
provenance. The default Saturn profile is a representative zonal approximation,
not a downloaded Cassini occultation. Product URLs and intended semantics are
listed in `PLANET_DATA_PRODUCTS` for LROC/MESSENGER/MOLA/TES/ETOPO/MODIS,
Magellan/Akatsuki, OPAL and Cassini.

## Validation and remaining backend work

Unit tests check field semantics, mapping, DEM and ellipsoid intersections, solar
distance/disc size, Lambert phase and inverse-square flux, ocean glint, Ross/Li
kernels, cloud epochs, ring transmission, vacuum/absorbing media, multiple orders,
FITS/PDS decoding and real SPK/PCK state against an independent ephemeris. Browser
tests compare GPU spectral radiance and aperture flux against analytic Lambert
radiometry and verify cache reuse on pause. Existing atmospheric spectral tests
exercise the independent float64 references.

`ObservationFixture` records TDB epoch, SPICE observer, filter responses and
calibrated radiance before tone mapping. Comparisons include integrated spectral
flux, limb profile, spatial RMS and terminator gradients; `phaseCurve` samples
the physical model over view/light geometry. The bundled tests are synthetic
physical fixtures and ephemeris checks, not calibrated image fits for all bodies.

A WebGPU/WGSL compute backend with pixel queues/compaction, spectral-major dispatch,
temporal cloud reprojection, a general terrain tile streamer and pupil-FFT optics
has not been added. The present GPU boundary is implemented in the existing
WebGL2 application; these backend algorithms remain distinct follow-up work and
must not be inferred from the shared physical data interfaces.
