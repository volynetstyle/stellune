varying vec2 uvCoord;
uniform vec3 bodyDirection;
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
uniform sampler2D appearanceMap;
uniform float appearanceMix;
uniform float appearanceMean;
uniform vec3 appearanceRadii;
uniform vec3 appearanceToward;
uniform vec3 appearanceRight;
uniform vec3 appearanceUp;
uniform float appearanceExtent;
uniform float appearanceDistance;
bool appearanceCoordinates(vec2 aperture, out vec2 mapping) {
  vec3 plane = (appearanceRight * aperture.x + appearanceUp * aperture.y) * appearanceExtent;
  float start = min(appearanceDistance, 2.0 * appearanceExtent);
  vec3 origin = appearanceToward * start + plane * (1.0 - start / appearanceDistance),
    ray = normalize(plane / appearanceDistance - appearanceToward),
    o = origin / appearanceRadii,
    d = ray / appearanceRadii;
  float a = dot(d, d),
    b = dot(o, d);
  vec3 perpendicular = cross(o, d);
  float discriminant = a - dot(perpendicular, perpendicular);
  if (discriminant < 0.0) return false;
  float distance = (-b - sqrt(discriminant)) / a;
  if (distance < 0.0) return false;
  vec3 point = origin + ray * distance;
  mapping = vec2(
    fract(atan(point.y, point.x) / 6.28318530718 + 0.5),
    clamp(0.5 - atan(point.z, length(point.xy)) / 3.14159265359, 0.0, 1.0)
  );
  return true;
}
void main() {
  vec3 observedRay = skyCameraRay(gl_FragCoord.xy / skyViewport * 2.0 - 1.0);
  float forward = dot(observedRay, skyBodyDirection);
  if (forward <= 0.0) discard;
  vec2 p =
    vec2(dot(observedRay, skyBodyRight), dot(observedRay, skyBodyUp) / verticalScale) /
    (forward * tan(bodyAngularRadius));
  vec2 apertureUv = p * 0.5 + 0.5;
  if (any(lessThan(apertureUv, vec2(0.0))) || any(greaterThan(apertureUv, vec2(1.0)))) discard;
  float coverage = texture2D(apertureCoverage, apertureUv).r;
  if (coverage <= 0.0) discard;

  vec3 direction = normalize(
    bodyTransportDirection + (bodyRight * p.x + bodyUp * p.y * verticalScale) * bodyAngularRadius
  );
  vec3 radiance = transmittedSpectrumRgb(
    texture2D(radiance0, apertureUv),
    texture2D(radiance1, apertureUv),
    texture2D(radiance2, apertureUv),
    direction
  );
  // Artistic RGB appearance is a display operation. Spectral radiance/flux and lunar sky lighting
  // retain their physical inputs; photographic colour maps are never treated as measured BRDFs.
  vec2 mapping;
  if (appearanceMix > 0.0 && appearanceCoordinates(p, mapping)) {
    vec3 colour = texture2D(appearanceMap, mapping).rgb;
    vec3 visual = dot(radiance, vec3(0.2126, 0.7152, 0.0722)) * colour / appearanceMean;
    radiance = mix(radiance, visual, appearanceMix);
  }
  vec3 foreground = texture2D(skyRadiance, gl_FragCoord.xy / viewportSize).rgb;
  // The radiance targets already contain transparent-volume/ring path radiance. Divide by coverage for alpha compositing.
  gl_FragColor = vec4(foreground + radiance / max(coverage, 1e-8), coverage * resolved);
}
