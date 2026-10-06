// Renders each visible point source using its PSF, flux, color, and projected solid angle.
uniform sampler2D psf;
uniform float opacity;
uniform float pointWeight;
varying float sourcePixelOmega;
varying vec3 color;
varying float incomingFlux;
varying float visible;
void main() {
  if (visible < 0.5) discard;
  float density = texture2D(psf, gl_PointCoord).r;
  gl_FragColor = vec4(
    color * incomingFlux * density / max(1.0e-12, sourcePixelOmega) * opacity * pointWeight,
    1.0
  );
}
