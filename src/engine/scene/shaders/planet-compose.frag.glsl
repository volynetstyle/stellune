varying vec2 uvCoord;
uniform sampler2D radiance0;
uniform sampler2D radiance1;
uniform sampler2D radiance2;
uniform sampler2D apertureCoverage;
uniform sampler2D skyRadiance;
uniform vec2 viewportSize;
uniform vec3 bodyTransportDirection;
uniform vec3 bodyRight;
uniform vec3 bodyUp;
uniform float bodyAngularRadius;
uniform float verticalScale;
uniform float resolved;
void main() {
  float coverage = texture2D(apertureCoverage, uvCoord).r;
  if (coverage <= 0.0) discard;
  vec2 p = uvCoord * 2.0 - 1.0;
  vec3 direction = normalize(
    bodyTransportDirection + (bodyRight * p.x + bodyUp * p.y * verticalScale) * bodyAngularRadius
  );
  vec3 radiance = transmittedSpectrumRgb(
    texture2D(radiance0, uvCoord),
    texture2D(radiance1, uvCoord),
    texture2D(radiance2, uvCoord),
    direction
  );
  vec3 foreground = texture2D(skyRadiance, gl_FragCoord.xy / viewportSize).rgb;
  // The radiance targets already contain transparent-volume/ring path radiance. Divide by coverage for alpha compositing.
  gl_FragColor = vec4(foreground + radiance / max(coverage, 1e-8), coverage * resolved);
}
