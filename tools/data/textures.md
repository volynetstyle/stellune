# Textures (public/textures)

`mars.avif`, `jupiter.avif`, `saturn.avif`, `uranus.avif`, `neptune.avif`: what a place of the planet reflects in X, Y and Z of the CIE 1931
observer under sunlight, relative to the mean of the planet, simple cylindrical from 0° E eastward, north up. Coded like sRGB, 8 bits,
lossy AVIF at 4:4:4. `saturn-rings.bin`: 16-bit numbers, the optical depth at 2,048 distances from the axis and then the albedo ×
phase function in X, Y, Z and V′. Their scales, laws, days and credits are in `src/physics/planetMapData.ts`, which
`pnpm data:planet-maps` writes with them. Sources and method: [spec/planets.md](../../spec/planets.md#patterns).

`moon.webp`: the reflectance of the lunar surface, 2048 × 1024, simple cylindrical, centred on 0° longitude, north up, mean
Earth / polar axes. One number per place: the reflectance at i = 30°, e = 0°, g = 30°, weighted by ȳ × the solar spectrum,
relative to the Moon's median. It is a description of the surface, not a picture of the Moon: it holds no colour, no shading and no phase.
The absolute level and the spectrum come from the ROLO photometric model (src/physics/moon.ts), the law of reflection from
src/physics/lunarSurface.ts.

Source: LROC WAC empirically normalized mosaic (WAC_EMP), bands 360–689 nm, 64 px/deg to 60° of latitude and the polar tiles at
152 px/deg beyond, PDS bundle LRO-L-LROC-5-RDR-V1.0, https://doi.org/10.17189/a6a1-mw73. Credit NASA / GSFC / Arizona State
University. Public domain (NASA media policy).

- The archive's polar tiles have another level (14–21 % by band). They are brought to the rest through the WAC mosaic normalized with
  Hapke's parameters, which has no step at 60°; under 1 % of a step is left.
- 4.4 % of the cells, nearly all beyond 80°, where the Sun hardly rises, have no data. They take the mean of the
  measured surface around them.
- Coding: 8 bits, the same in all three channels, lossless WebP. Reflectance = 0.3784805616198869 × 6.561899518748561^(code/255)
  (src/render/moonMap.ts); the error is under 0.4 % everywhere, and 0.006 % of the cells are clipped.

It replaced `moon.jpg` (NASA SVS 4720), an sRGB visualization, whose pattern was off by 0.112 mag RMS per 1′ patch against DSCOVR EPIC; this
map with its law is off by 0.038. The build, the rules and the tests: lab/moon-surface on the branch of that name (22fffa0).
