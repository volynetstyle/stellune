# Textures (public/textures)

`moon.jpg`: lunar normal albedo, 2048 × 1024, simple cylindrical, centred on 0° longitude, north up. From the
LRO Wide Angle Camera colour mosaic distributed in NASA's CGI Moon Kit (Scientific Visualization Studio,
https://svs.gsfc.nasa.gov/4720). Credit NASA / GSFC / Arizona State University. Public domain (NASA media policy).

Only its luminance is used, as the spatial pattern of albedo; the absolute level and the spectrum come from the
ROLO photometric model (src/physics/moon.ts).

Stored losslessly re-packed from the kit's JPEG: `jpegtran -copy none -optimize` (libjpeg-turbo). The DCT coefficients
are unchanged, so it decodes to the same pixels; only the metadata (EXIF, Photoshop thumbnails, XMP, the sRGB ICC
profile, which the app ignores) and the Huffman tables changed, 457,942 → 439,847 bytes. Not progressive: that saves
12 KB more but decodes 2.4 times slower.
