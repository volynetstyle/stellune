# Planetary scientific data

The bundled planetary kernels are the original NAIF/JPL files:

- [DE432s SPK](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de432s.bsp)
- [PCK00011 text planetary constants](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/pck00011.tpc)
- [NAIF0012 leap-second kernel](https://naif.jpl.nasa.gov/pub/naif/generic_kernels/lsk/naif0012.tls)

Credit NASA/JPL/NAIF. Their internal headers contain provenance and usage information.
DE432s covers approximately 1950–2050. It contains outer-planet system barycenters,
not all planet-center and satellite ephemerides. Stellune reports these assumptions
in world-state metadata and uses the analytic provider outside supported coverage.

`Moon.json` was decoded from NASA PDS LRO LOLA `LDEM_4` V3.0:
[data description and mapping](https://pds-geosciences.wustl.edu/lro/lro-l-lola-3-rdr-v1/lrolol_1xxx/data/lola_gdr/cylindrical/img/ldem_4.lbl).
Credit NASA Goddard Space Flight Center, the LRO LOLA Science Team and David E. Smith.
Samples are signed little-endian 16-bit integers; elevation is DN × 0.5 m relative
to radius 1,737,400 m. The native grid is 1440 × 720, 4 pixels per degree. Longitude
is east-positive, 0–360°, and rows run north to south. Original product data cover
2009–2016; this is not a 2026 measurement. The recipe records the input SHA-256.

The source map uses the DE421 mean Earth/polar-axis frame. Mapping it into the
text-PCK IAU lunar frame is an explicit approximation until the corresponding
binary lunar frame kernels are added.

No CGI Moon Kit JPEG, Magellan radar image, enhanced-colour Mercury image or OPAL
preview has been relabelled calibrated visible reflectance. The other bundled
planetary optical parameters are labelled reference approximations in the catalog;
their spatial fields must be replaced with calibrated/retrieved products before
scientific comparison to observations.
# Visual planet maps

Planet maps by Solar System Scope / INOVE, https://www.solarsystemscope.com/textures/,
licensed under Creative Commons Attribution 4.0 International:
https://creativecommons.org/licenses/by/4.0/.

The self-hosted JPEG derivatives in `textures/` are resized to 256, 1024 and 2048
pixels wide and recompressed. Their original download URLs, source SHA-256 hashes,
derivative sizes and measured linear luminance are recorded in `appearances.json`.
The Venus map depicts the cloud tops. These maps are artistic visual references,
including enhanced colour and filled gaps; they are not calibrated reflectance or
optical-depth measurements. They colour the final displayed disc without altering
the physical spectral fields, aperture flux, rings or sky illumination.
