uniform float apertureMeters;
uniform float aberrationArcsec;
uniform float seeingArcsec;
uniform float beta;
uniform float pixelsPerRadian;
uniform float kernelSize;
uniform float wingFraction;
uniform float rayAxes;
uniform vec4 wavelengths[3];
layout(location = 0) out vec4 kernel0;
layout(location = 1) out vec4 kernel1;
layout(location = 2) out vec4 kernel2;
vec4 kernelDensity(int group) {
  vec4 diffraction = 1.028 * wavelengths[group] * 1e-9 / apertureMeters;
  float blur = length(vec2(aberrationArcsec, seeingArcsec)) / 206264.806247;
  vec4 fwhm = clamp(
      sqrt(diffraction * diffraction + blur * blur) * pixelsPerRadian,
      1.0,
      kernelSize / 8.0
    ),
    alpha = fwhm / (2.0 * sqrt(pow(2.0, 1.0 / beta) - 1.0));
  vec2 p = gl_FragCoord.xy - kernelSize * 0.5;
  vec4 core = vec4(0.0);
  for (int y = 0; y < 4; y++)
    for (int x = 0; x < 4; x++) {
      vec2 offset = (vec2(float(x), float(y)) + 0.5) / 4.0 - 0.5;
      float radiusSquared = dot(p + offset, p + offset);
      core +=
        (beta - 1.0) /
        (3.14159265359 * alpha * alpha) *
        pow(1.0 + radiusSquared / (alpha * alpha), vec4(-beta)) /
        16.0;
    }
  vec4 wings = vec4(0.0),
    transverse = max(vec4(0.35), fwhm * 0.18),
    longitudinal = fwhm * 9.0;
  for (int axis = 0; axis < 3; axis++) {
    if (float(axis) >= rayAxes) break;
    float angle = float(axis) * 3.14159265359 / rayAxes;
    float along = p.x * cos(angle) + p.y * sin(angle),
      across = -p.x * sin(angle) + p.y * cos(angle);
    wings +=
      exp(-0.5 * across * across / (transverse * transverse)) *
      pow(1.0 + along * along / (longitudinal * longitudinal), vec4(-1.5)) /
      (6.28318530718 * transverse * longitudinal);
  }
  return mix(core, wings, wingFraction);
}
void main() {
  kernel0 = kernelDensity(0);
  kernel1 = kernelDensity(1);
  kernel2 = kernelDensity(2);
}
