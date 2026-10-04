# Human view, angular size and illumination

## Research and reference pages

- [Grigsby & Tsou, Vision Research (1994)](https://pubmed.ncbi.nlm.nih.gov/7975319/) describes approximately 120° of overlapping visual field. [Clinical Methods: Visual Fields](https://www.ncbi.nlm.nih.gov/books/NBK220/) gives peripheral extents of about 60° upward and 75° downward. These are population descriptions, not an individual's calibration.
- [NASA: XDF Moon Comparison](https://science.nasa.gov/asset/hubble/xdf-moon-comparison/) gives the Moon's angular diameter as approximately half a degree. Stellune uses the date-dependent topocentric radius from Astronomy Engine rather than a fixed half-degree sprite.
- [Jensen et al., Night Rendering (2000)](https://graphics.stanford.edu/~henrik/papers/night/night.pdf) separates source illumination, lunar surface reflection, atmospheric propagation and visual tone reproduction. It describes Earth as a secondary source for the Moon and stresses that perceived night appearance depends on adaptation and display conditions.
- [Spencer, Shirley, Zimmerman & Greenberg, Physically-Based Glare Effects for Digital Images (1995)](https://doi.org/10.1145/218380.218466), also listed on [Zimmerman's publications page](https://www.sci.utah.edu/~kuzimmer/publications.html), motivates distinguishing optical glare from the angular extent of a source. The present code does not implement that paper's complete ocular scattering model.
- Photographic examples inspected: [Twilight crescent Moon, ESO/G. Brammer](https://www.eso.org/public/images/brammer_9582/) and [Earth in its own shadow, ESO/M. Claro](https://www.eso.org/public/images/earthshine-5861/). The former shows a thin limb distinct from the sky; the latter illustrates twilight colour structure. They are qualitative references, not radiometric calibration images: camera exposure, processing and weather are not available. The similarly named ESO `eso1210c` is labelled artwork and is not used as a photographic measurement.

## View and object geometry

The default is **Human Wide**: physical angular scale in the central region, with a continuous monotonic compression of peripheral directions into the rectangular display. **True Scale 1×** and **Survey / Fisheye** are selectable in settings. See [the perceptual projection model](perceptual-projection.md) for the forward/inverse equations, physical calibration, peripheral response and limitations.

Screen calibration supplies CSS pixels per mm and eye distance. Until calibration, the model explicitly uses an estimated 96 CSS px/inch and 600 mm. The exact central radius is at most 8°, reduced to fit small displays. At the centre, an angular radius α occupies `D × pixelsPerMm × tan(α)` CSS pixels. Device pixel ratio changes render resolution while preserving apparent size.

Wheel, pinch and keyboard zoom enter a magnified rectilinear view. Zoom survives resizing; **Human field of view** restores the calibrated Human Wide projection. FOV telemetry is the equivalent vertical screen/camera angle, rather than the nonlinear sky coverage.

The approximately 190° horizontal peripheral field uses an azimuth-dependent angular map; it does not pass through a rectilinear camera frustum. Physical radius and source flux remain independent of optical mode, phase or PSF footprint.

Small discs and limb/terminator pixels use 4×4 pixel integration. Projected angular limb samples bound a drawing quad with a one-pixel margin. Each fragment reconstructs its actual sky direction. A thin crescent retains a fractional pixel contribution rather than receiving an enlarged sprite.

An identical retinal size requires measured display scale and eye distance: browsers cannot infer them. Physical 1:1 applies to the calibrated central zone in Human Wide, and the entire visible region in True Scale. The peripheral response is an engineering approximation; individual acuity, crowding, head tracking and eye tracking remain outside this implementation.

## Lighting and perception corrections

- Atmospheric transport produces scene colour without applying human visual adaptation. Solar light uses the Preetham fit; the photometric moon/night terms use neutral D65 chromaticity because they supply V-band brightness, not a measured spectrum. The daylight fit is held at the horizon when the Sun is below it, avoiding polynomial extrapolation; luminance still follows the actual solar altitude. Default turbidity is 2. These are RGB approximations, not spectral twilight reconstruction.
- Mesopic desaturation runs once, at final display output. Low-light perception becomes neutral rather than an imposed blue colour. Bright local pixels can remain photopic even when the background is dark; the Moon is not globally tinted by rod vision.
- Exposure accounts for incoming light from visible sources, including the Moon, in addition to the sky. A Gaussian gaze weighting with σ=5° approximates centre-weighted adaptation. This is an explicit engineering assumption, not a parameter fitted to an individual eye or a reproduction of Ferwerda's complete adaptation model. Flux and angle are the inputs, so changing a sprite's size cannot change the measured physical light. Adaptation and exposure remain GPU calculations; no frame-loop readback is added.
- Eye-mode point sampling uses atmospheric seeing and a unit-sum display kernel with a one-pixel floor. It does not simulate ocular aberration/diffraction before the viewer's real eye applies them. Camera and telescope modes retain instrument PSFs; no decorative fixed six-ray ocular wing component is used.
- Ground receives direct lunar irradiance with altitude projection, atmospheric transmission and eclipse visibility, in addition to direct sunlight and diffuse sky irradiance.
- Earthshine uses a uniform Lambertian Earth with reflectance 0.3, inverse-square attenuation and Earth phase `Φ(α) = (sin α + (π−α) cos α)/π`. It illuminates the lunar surface as a secondary source, using mean lunar reflectance 0.072 and relative albedo-map detail. Clouds, oceans and Earth's changing reflectance are omitted; this is not an artificial glow around the disc.

## Validation

Unit tests verify field bounds, angular projection and resolution scaling, flux-based gaze weighting, and Earth phase/distance scaling. Browser tests verify default/reset/resize behaviour, measure the full Moon's rendered diameter against its angular projection, check halo colour and brightness, and check that a thin crescent survives pixel integration. The previous 100-case double-precision comparison still verifies the unchanged Schaefer luminance equations, independently of these colour and perception changes.
