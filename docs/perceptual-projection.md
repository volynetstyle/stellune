# Stellune perceptual projection

The observation pipeline is `WorldState → topocentric geometry → AngularSky → radiance → atmosphere → perceptual field → angular projection → physical display`. Source direction, angular radius and incoming flux remain physical sky quantities. Three.js distances are placement conveniences, not the definition of apparent size.

## Modes and interaction

- **Human Wide**, the default, preserves physical angular scale around the viewing direction and compresses peripheral directions into the whole rectangular viewport. The engineering field boundary is an ellipse in angular polar coordinates: ±95° horizontally, +60° upward and −75° downward.
- **True Scale 1×** uses ray/plane intersection everywhere. It shows only the sky that fits the calibrated screen.
- **Survey / Fisheye** maps a circular sky cap with a 100° radius into the rectangular viewport. It provides a 200° overview, without a physical 1:1 centre.

Dragging rotates the viewing direction. Wheel, pinch and keyboard zoom enter a magnified rectilinear view; the settings panel identifies this state. Selecting a projection mode restores that mode at its calibrated scale. **Human field of view** restores Human Wide. Magnified views survive resizing; calibrated views recompute from the new physical viewport size.

FOV telemetry reports the equivalent vertical display/camera angle, **not** the nonlinear sky coverage. `SceneSnapshot.projection`, `zoomed` and `exactRadiusDegrees` identify the actual geometry.

## Display calibration

The initial estimate is 96 CSS px/inch and an eye distance of 600 mm. These are defaults, not measurements. Settings explicitly mark an uncalibrated display.

Open **Calibrate display**, match the floating rectangle to an 85.60 × 53.98 mm card, enter the eye-to-screen distance, then press **Use this calibration**. CSS pixels per mm determine the physical dimensions of the *canvas*, rather than the entire monitor. Device pixel ratio changes sampling resolution without changing physical scale. Browser zoom or changing monitors requires a new calibration. Calibration and mode are included in device-local preferences and exported settings; older version-1 settings still load.

The model also accepts horizontal and vertical eye offsets through the scene API. The screen's coordinate frame rotates with the viewing camera. Eye offsets are constrained to 95% of the viewport's half dimensions to keep normal fixation inside the display. This is a static off-axis model; camera/IMU head tracking and gaze tracking are not implemented.

## Forward and inverse mapping

For a normalized camera-space direction `d`, `θ = atan2(length(d.xy), −d.z)` and `φ = atan2(d.y, d.x)`. Screen half dimensions are `a,b`, eye distance is `D`, and the eye's projected screen position is `ex,ey`.

Along an azimuth, the screen boundary is

`rmax = min((a − sign(cos φ) ex)/|cos φ|, (b − sign(sin φ) ey)/|sin φ|)`

and `ρmax = atan(rmax/D)`. The exact central radius is `θ0 = min(8°, 0.8 × smallest available screen half angle)`. A phone or a distant display therefore gets a smaller exact zone rather than an impossible fixed 8° circle.

Human Wide uses `F(θ)=θ` within that zone and, outside it,

`F(θ)=θ0 + x/(1+kx)`, where `x=θ−θ0` and `k=1/(ρmax−θ0)−1/(θmax−θ0)`.

Thus `F(θ0)=θ0`, `F′(θ0)=1`, `F(θmax)=ρmax`, and the derivative is positive. The transition is C1 in the radial coordinate; it is not C2. A rectangular boundary has changes in azimuthal derivative at corner rays. For typical calibrated displays `ρmax < θmax`, so peripheral radial scale decreases continuously.

If the screen physically subtends more than the engineering field boundary in a direction, the boundary extends to that physical angle and the mapping there becomes 1:1. This avoids peripheral expansion on unusually large or close displays.

The inverse uses `θ=θ0+y/(1−ky)` where `y=ρ−θ0`. Physical intersection is `xscreen=ex+D tan(ρ) cos φ`, `yscreen=ey+D tan(ρ) sin φ`. The centre therefore preserves angular distances between arbitrary central rays, rather than only matching one object's diameter.

## Rendering and perception

All source and overlay materials share the same projection uniforms. Atmosphere, galactic background and terrain evaluate the inverse sky ray for every pixel; they have no perspective frustum gaps beyond 90°. Constellations and grids project their subdivided sky directions, and text sprites keep a readable footprint around their projected anchor. CPU selection uses the same forward transform. The lab exposes forward/inverse transforms for diagnostics.

Resolved bodies project 64 points on their angular limb to bound a drawing quad. Each fragment reconstructs its sky ray and samples the body in its angular tangent basis. Narrow compressed discs integrate circle/pixel intersections along their most compressed axis, so a disc narrower than a supersample interval retains fractional coverage. Existing limb/terminator sampling, surface photometry, occultation and Earthshine remain in angular/source coordinates. Physical disc size is independent of optical mode.

Point sources use a local angular Jacobian and the covariance `J Jᵀ` to orient and scale the instrument/atmosphere PSF on screen. Its normalized kernel preserves flux; unresolved widths have a one-pixel sampling floor, and hardware point-size limits still bound large footprints. Eye mode uses atmospheric seeing plus that display sampling floor; ocular aberration/diffraction are supplied by the viewer's real eye. Camera and telescope modes retain their instrument profiles.

Original sky eccentricity is reconstructed in the final display pass. In Human Wide eye mode, an engineering response reduces colour, mixes a small spatial neighbourhood and attenuates the outer field. It does not alter source photometry or add a temporal eye filter. These choices are not a measured model of individual acuity, crowding or contrast sensitivity. Survey and True Scale do not apply this peripheral response. Adaptation and mesopic tone reproduction still run once at display output.

The bright-disc exposure limiter uses the local projected area from the angular Jacobian. A source compressed into a thin peripheral strip therefore does not constrain exposure as if its original angular disc occupied the centre. Centre-weighted gaze metering continues to use incoming flux and original angular separation.

## Verification

Unit tests cover the central invariant, radial continuity and slope, strict monotonicity, edge constraints over 360 azimuths and portrait/landscape viewports, inverse round trips with displaced eyes, physical Moon size, CSS/resolution scaling, and nonsingular local Jacobians. Browser tests exercise all modes, measure the central Moon, verify projected coordinates and preference persistence, and collect screenshots and shader errors. Existing lunar phase/colour and camera navigation tests exercise the magnified view.

The physical screen plus eye-position construction follows the generalized perspective approach described in [Pape et al., CAVE stereo rendering](https://www.evl.uic.edu/pape/papers/cavestereo.ei99/3639B-42.pdf). The visual-field dimensions are engineering defaults informed by [visual-field anatomy](https://pmc.ncbi.nlm.nih.gov/articles/PMC8208705/); they are not a user's physiological calibration.
