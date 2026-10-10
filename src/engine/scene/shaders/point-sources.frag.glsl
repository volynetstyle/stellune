// Renders each visible point source using its PSF, flux, color, and projected solid angle.
uniform sampler2D psf;
uniform float opacity;
uniform float pointWeight;
varying float sourcePixelOmega;
varying float sourcePsfScale;
varying vec3 color;
varying float incomingFlux;
varying float visible;
#if SPECTRAL_PSF_ENABLED
varying vec4 observedSpectrum0;
varying vec4 observedSpectrum1;
varying vec4 observedSpectrum2;
uniform float gpuPsfEnabled;
uniform float psfSize;
uniform sampler2D spectralPsf0;
uniform sampler2D spectralPsf1;
uniform sampler2D spectralPsf2;
uniform sampler2D spectralPsfNorm0;
uniform sampler2D spectralPsfNorm1;
uniform sampler2D spectralPsfNorm2;
#endif
void main() {
  if (visible < 0.5) discard;
  float density = texture2D(psf, gl_PointCoord).r;
  vec3 radiance = color * density;
  #if SPECTRAL_PSF_ENABLED
  {
    vec4 a =
      observedSpectrum0 *
      texture2D(spectralPsf0, gl_PointCoord) /
      max(vec4(1e-30), texture2D(spectralPsfNorm0, vec2(0.5)) * psfSize * psfSize);
    vec4 b =
      observedSpectrum1 *
      texture2D(spectralPsf1, gl_PointCoord) /
      max(vec4(1e-30), texture2D(spectralPsfNorm1, vec2(0.5)) * psfSize * psfSize);
    vec4 c =
      observedSpectrum2 *
      texture2D(spectralPsf2, gl_PointCoord) /
      max(vec4(1e-30), texture2D(spectralPsfNorm2, vec2(0.5)) * psfSize * psfSize);
    vec3 xyz = vec3(0.0);
    for (int i = 0; i < 4; i++)
      xyz +=
        a[i] * transportWeights[i].xyz +
        b[i] * transportWeights[i + 4].xyz +
        c[i] * transportWeights[i + 8].xyz;
    radiance = max(vec3(0.0), transportXyzToRgb(xyz));
  }
  #endif
  gl_FragColor = vec4(
    radiance *
      incomingFlux /
      max(
        1.0e-12,
        skyPixelOmega(skyCameraRay(gl_FragCoord.xy / skyViewport * 2.0 - 1.0)) *
          sourcePsfScale *
          sourcePsfScale
      ) *
      opacity *
      pointWeight,
    1.0
  );
}
