# GPU atmosphere and display pipeline

The previous single-scattering sky became nearly black as the Sun crossed the horizon. The replacement evaluates daylight, twilight, moonlight and natural night luminance together, without switches at 0°, −6°, −12° or −18°. Ground illumination and exposure use this same sky.

## References and scope

The reference implementation inspected was [Stellarium Web Engine](https://github.com/Stellarium/stellarium-web-engine/tree/15cd08a266a9fed1081bb5cd8fe62984943a9286), specifically `src/skybrightness.c`, `src/modules/atmosphere.c` and `data/shaders/atmosphere.glsl`. Its brightness model cites Schaefer (1998); the published foundations are:

- B. E. Schaefer, [Astronomy and the Limits of Vision (1993)](https://doi.org/10.1016/0083-6656(93)90113-X): extinction, air mass, twilight and limiting visibility. [Full paper](https://www.uai.it/pianeti/wp-content/uploads/2021/03/ppr_Sch93-1.pdf).
- K. Krisciunas and B. E. Schaefer, [A Model of the Brightness of Moonlight (1991)](https://articles.adsabs.harvard.edu/pdf/1991PASP..103.1033K): lunar scattering and extinction.
- A. J. Preetham, P. Shirley and B. Smits, [A Practical Analytic Model for Daylight (1999)](https://doi.org/10.1145/311535.311545): Perez angular distribution and zenith chromaticity polynomials.
- H. W. Jensen et al., [A Physically-Based Night Sky Model (2001)](https://graphics.stanford.edu/papers/nightsky/): night illumination and visual adaptation.

`sky-model.glsl` is an independent implementation of the mathematical equations. No upstream C or shader file is included in the application. Stellarium Web Engine itself is AGPLv3/commercially licensed. This implementation reproduces its analytic brightness and chromaticity model, not its entire renderer or tone mapper.

## Equations and units

Air mass is `X(c) = 1 / (c + 0.025 exp(−11c))`, with negative source altitude using horizon air mass 40. Extinction sums molecular, aerosol, ozone and water terms, dependent on observer elevation, latitude, month, temperature and humidity. Transmission is `10^(−0.4 k X)`.

The angular scattering function is `229086.77 (1.06 + cos²ρ) + 10^(6.15 − 1.43239ρ) + 18886.28/ρ²`, with ρ in radians and a minimum separation of 1°. The solar daylight exponential uses the reference's additional 0.001 rad offset.

Twilight brightness has exponent `−6.724 + 22.918312 hSun + 0.063661977 θView/max(k,0.05)` and multiplier `1.7453293/ρSun × (1 − transmission)`. Solar brightness is the minimum of daylight and twilight. The moon term uses its apparent magnitude, altitude attenuation over 0–15° and eclipse visibility. Natural night brightness follows the reference's solar-cycle and zenith-angle terms, and is evaluated at every time of day.

Brightness converts to cd/m² using `(1e−5/π)/1.11e−15`. Preetham xy chromaticity combines with this Y; linear sRGB is gamut-clipped and renormalized to preserve Y. The existing renderer's V-band radiometric convention uses 683 lm/W. This is a band conversion, not a broadband solar energy calculation. Twilight luminance and colour use the same GLSL functions in the atmosphere pass and the metering pass.

The GPU metering pass samples the visible sky and integrates 128 equal-solid-angle hemisphere samples with a cosine weight. It produces exposure, photopic fraction, diffuse horizontal irradiance and field luminance in a ping-pong float texture. Terrain receives that diffuse illumination plus the existing direct solar term. Normal rendering has no GPU-to-CPU pixel readback; the lab diagnostics explicitly read one pixel for tests.

## Deliberate differences and limitations

- Accurate exponential and stable `atan(length(cross), dot)` angular functions replace upstream fast approximations. Angles remain stable near coincident directions and at the horizon.
- Natural night light is always included. The reference's extra arbitrary blue pedestal is omitted; twilight cannot disappear through a conditional night/day branch.
- The current human-vision changes move mesopic perception entirely to the display pass and remove the upstream 0.08 colour calibration. Existing ACES and sRGB output remain; exposure adapts exponentially on the GPU. Consequently screenshots are not pixel-identical to Stellarium. See [human-vision.md](human-vision.md) for source-aware gaze metering and local photopic response.
- Without usable local weather, defaults remain 15°C, 40% relative humidity and turbidity 2. These are assumptions, not weather observations. See [local-weather.md](local-weather.md) for the weather-derived optical estimate. Preetham is an analytic daylight approximation, held at the horizon for twilight chromaticity, with limited sunset spectral accuracy. This is not a spectral multiple-scattering solver or a Bruneton atmosphere LUT.
- Hemisphere irradiance uses numerical quadrature. Its sampling precision differs from the analytic brightness calculations.

## Screen handling

HDR sky and scene targets match the actual WebGL drawing-buffer dimensions exactly. Pixel ratio changes are observed independently of CSS size, including browser zoom or moving between monitors; the existing performance cap is 1.75. Final output applies screen-fixed interleaved gradient noise after sRGB conversion, at ±0.5 output-buffer quantization steps. It is independent of simulation time, camera and sky coordinates, so there is no animated noise pattern. The minimum RGB bit depth is queried from WebGL rather than assumed. Browser APIs expose the framebuffer bit depth, not the monitor panel's true bit depth or calibration; panel-side temporal dithering cannot be controlled here.

## Verification

`tests/e2e/atmosphere.spec.ts` compares GPU luminance against a double-precision reference for 100 cases: day, horizon, civil/nautical/astronomical twilight, night, moon phases and altitudes, eclipse visibility and elevated observers. Each component must differ by less than 0.2%; boundary pairs check continuity. Scene tests record exposure and luminance and capture six sunset stages. Output tests check that dithering is static across identical draws and distributes a sub-LSB gradient over adjacent output codes rather than coherent bands.
