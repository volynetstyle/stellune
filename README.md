# Stellune

A photorealistic sky as seen by one person standing at one place on Earth: WebGPU, spectral light transport,
JPL ephemerides, and a model of the human eye.

```
pnpm install
pnpm dev            # http://localhost:5173
```

It needs a browser with WebGPU (Chrome or Edge 113+, Safari 26+). Query parameters choose the scene, for example
`?t=2026-06-21T18:20:00Z&az=310&el=3&fov=70`. Other parameters: `lat`, `lon`, `h`, `aod`, `ozone`, `seed`,
`look=sun|moon|<planet>`, `rate`, `ev`, plus the switches `terrain`, `milkyway`, `refraction`, `glare`, `mesopic`,
`chromatic`, `eye` and `labels` (`0` or `1`). `fov=natural` (with `screen`, the diagonal in inches, and
`distance`, eye to screen in cm) keeps the field of view at which the screen is a window. The panel's
**Natural size** button does the same.

## Sizes are angles

A body's size belongs to the sky, not to the camera. The Sun and the Moon are caps on the sphere of directions:
every ray within α = asin(R/d) of the centre, with d the topocentric distance. The camera only decides which rays
to trace, using a rectilinear projection up to a 60° FOV that moves toward stereographic at 120°. So changing the FOV
changes how many pixels the Moon covers, never its angle. The readout shows both, for example `Disc 31.1′ · 466 px`.

The Moon looks the size it does in the sky only when the screen subtends the same angle as the image: FOV =
2·atan(H / 2D), with H the image's physical height and D the eye's distance from the screen. For a 24″ 16:9
monitor at 60 cm, that is 28° vertically, and the Moon covers about 19.6 of 1080 rows.

Directions are built with vector arithmetic, not with WGSL's asin, acos or atan2. The WGSL spec allows those
thousands of ULP of error, which is several arcseconds and enough to move a limb by pixels in a narrow view.

## The idea

The observer never moves, so the image depends only on direction and time. Each piece of work is done at the rate
its cause changes, and no faster:

| When | What is computed |
| --- | --- |
| Once per place | The atmosphere medium and its optical top; transmittance and multiple-scattering LUTs; the refraction table; procedural terrain (2 cascades of 2048², ±12 km and ±150 km); the terrain horizon panorama |
| When the Sun or Moon moves measurably | The sky radiance map (512×256, rebuilt in 8 bands into a back buffer and then swapped); a 64×32 spectral sky; the L2 spherical harmonics for terrain irradiance; the aerial-perspective volume (128×64×32) |
| When the view or the sky changes | The scene pass: sky, terrain, Moon disc, Sun disc, Milky Way, zodiacal light |
| Every frame | Eye adaptation (compute); star culling on the GPU with an indirect draw; points; display (glare, mesopic vision, colour constancy, tone) |

A static frame costs about 2 GPU-ms at 1080p on an Intel Iris Xe.

## Physics

- **Time and frames.** JPL DE440s, cut into per-decade chunks with the original Chebyshev records, unmodified.
  Then TT/TDB/UT1, the IERS 2003 frame bias, IAU 2006/2000B precession–nutation, GAST, and WGS84 geodetic ENU.
  Light time, aberration and annual parallax are applied.
- **Atmosphere.** A spectral model in 16 bands of 25 nm over 380–780 nm:
  - Air is a hydrostatic US Standard 1976 column with Rayleigh cross sections from Bodhaine 1999.
  - Ozone uses Bremen cross sections.
  - Aerosol has a boundary layer plus a stratospheric layer.

  The top is not fixed at 100 km. It is derived as the altitude above which singly scattered twilight sunlight, on
  the most demanding (grazing) ray, stays below a tenth of the natural night sky. That gives about 208 km. The sky
  is integrated per pixel direction against Hillaire 2020 LUTs. Night sources are airglow (2.2e-4 cd/m² at the
  zenith) and the scattered night light it produces.
- **Refraction.** Ray integration through the same air column, tabulated per place. Terrain uses an effective
  Earth radius (k = 0.13).
- **Sun.** Spectral irradiance at the actual distance, with limb darkening.
- **Moon.** The ROLO model (Kieffer & Stone 2005), Lommel–Seeliger disc shading normalized to the ROLO
  disc-equivalent reflectance, the LRO albedo map for the pattern, and earthshine from a Lambert Earth.
- **Stars.** HYG v3.8 rendered with Planck spectra, a Moffat point-spread function, the Crumey 2014 visibility
  threshold, and scintillation. Proper motion, parallax and aberration are applied on the GPU.
- **Milky Way.** The Gaia EDR3 sky map, calibrated to S10 against Leinert 1998 and Roach & Gordon 1973, with the
  resolved stars removed.
- **Zodiacal light.** An analytic fit to Leinert et al. 1998 (table 17), in S10.
- **Terrain.** Procedural on the GPU: regional ridged massifs, plains and valleys, and land-cover spectra. Detail
  is added only down to the pixel footprint, so it never aliases. A horizon-scan panorama brackets the ray march.
- **Eye.**
  - Hemisphere metering, independent of the camera, with field metering for eyepiece views below 15°.
  - CIE MES2 mesopic vision.
  - CIE 146:2002 disability glare.
  - CAT02 chromatic adaptation to the measured illuminant.

## Layout

```
src/astro/      time scales, ephemeris reader, Earth orientation, apparent places
src/physics/    atmosphere medium, refraction, spectral constants, sources, lunar photometry
src/render/     WebGPU device, assets, per-frame inputs, projection, renderer, timer, WGSL shaders
src/app/        UI: panel, labels, controls, query parameters
tools/          build scripts for the data in public/data (ephemeris, stars, Milky Way, spectral tables)
checks/         headless Chrome: scene captures (check:gpu), angular invariant (check:angular), benchmarks, probes
tests/          vitest: astronomy against fixtures, physics, photometry, projection
```

## Checks and CI

`pnpm typecheck`, `pnpm test` and `pnpm build` run on every push. CI then renders every scene with WebGPU on
SwiftShader (`STELLUNE_GPU=swiftshader pnpm check:gpu`) and keeps the screenshots as an artifact.

`pnpm check:angular` renders the analytic disc coverage (`?geometry=1`) of the Sun and the Moon. It covers FOVs
from 0.5° to 140°, three viewport shapes, and the disc both centred and off-axis. It rebuilds rays from the pixels
and requires the following:

- Every limb crossing lies within 0.15 px of α from the centre.
- Every partly covered pixel puts the limb at α to within 0.01 px, or within 0.05″ where a pixel is only an arcsecond
  or two (float32 is the limit there).

Benchmarks
(`pnpm bench [seconds]`) take GPU timestamps per pass. On SwiftShader they show relative cost between commits.
Real GPU numbers come from the `bench-gpu` job, which runs when a self-hosted runner labelled `[self-hosted, gpu]`
exists and the repository variable `GPU_RUNNER` is `true`.

## Where it comes from

This rebuild merges two earlier projects:

- **From Stellune:** the spectral medium, the ephemeris and Earth-orientation chain, integrated refraction, the CIE
  data, and the eye (metering independent of the camera, mesopic vision, glare).
- **From ReflexWorld:**
  - Its principles: the world is independent of the camera, cost follows information, and work is recomputed only
    when its causes change.
  - The LUT architecture and WebGPU execution.
  - GPU procedural terrain.
  - The ROLO coefficients with the corrected sign of d2.

What was dropped:

- ReflexWorld's RGB haze.
- Any fixed 100 km atmosphere.
- Per-frame sky integration.
- Ray marches without a step bound.
- Every display-side trick that changed the physics.

## Known limitations

- DUT1 is a parameter (default 0). Polar motion (< 0.5″) is ignored.
- Multiple scattering uses Hillaire's isotropic approximation.
- The ROLO model has three bands, interpolated across the 16 spectral bands.
- Terrain is lit by the sky irradiance at the observer (spherical harmonics), not per point.
- Airglow is multiply scattered only through the night-diffuse term.
- Adaptation metering does not include the zodiacal light or the Milky Way.
- Planets are points with correct brightness and colour: no surface maps, no Saturn rings.

## Data and licences

Code: MIT. The data keep their own licences:

- **Ephemeris:** JPL DE440s (NASA/JPL, NAIF), public domain.
- **Stars:** HYG v3.8 by David Nash (astronexus), CC BY-SA 4.0.
- **Milky Way:** ESA/Gaia/DPAC, CC BY-SA 3.0 IGO.
- **CIE 1931 2° observer and CIE 1951 scotopic V′(λ):** CIE, CC BY-SA 4.0 (doi:10.25039/CIE.DS.xvudnb9b).
- **Moon albedo:** LRO WAC mosaic, NASA/GSFC/Arizona State University, public domain. See
  [public/textures/README.md](public/textures/README.md).
