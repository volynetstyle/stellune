// Shades resolved spherical bodies, including surface lighting, shadows, albedo, and occultation.
varying vec2 uvCoord;
uniform vec3 light;
uniform float radiance;
uniform float resolved;
uniform vec3 bodyDirection;
uniform vec3 bodyTransportDirection;
uniform vec3 bodyRight;
uniform vec3 bodyUp;
uniform float bodyAngularRadius;
uniform vec3 sourceCenter;
uniform float sourceRadius;
uniform vec3 observerCenter;
uniform vec4 blockers[__BLOCKER_CAPACITY__];
uniform int blockerCount;
uniform float emissive;
uniform float scatteringLaw;
uniform sampler2D albedo;
uniform float hasAlbedo;
uniform vec3 color;
uniform vec2 poleRotation;
uniform sampler2D skyRadiance;
uniform vec2 viewportSize;
uniform float radiusPixels;
uniform float verticalScale;
uniform vec3 secondaryLight;
uniform float secondaryRadiance;
float overlap(float r, float s, float d) {
  if (d >= r + s) return 0.0;
  if (d <= abs(r - s)) return 3.14159265 * min(r, s) * min(r, s);
  float x = clamp((d * d + r * r - s * s) / (2.0 * d * r), -1.0, 1.0);
  float y = clamp((d * d + s * s - r * r) / (2.0 * d * s), -1.0, 1.0);
  return r * r * acos(x) +
  s * s * acos(y) -
  0.5 * sqrt(max(0.0, (-d + r + s) * (d + r - s) * (d - r + s) * (d + r + s)));
}
float visibility(vec3 p) {
  if (blockerCount == 0) return 1.0;
  vec3 s = sourceCenter - p;
  float sl = length(s);
  float r = asin(clamp(sourceRadius / sl, 0.0, 1.0));
  float v = 1.0;
  for (int i = 0; i < __BLOCKER_CAPACITY__; i++) {
    if (i >= blockerCount) break;
    vec3 b = blockers[i].xyz - p;
    float bl = length(b);
    if (bl >= sl || dot(s, b) <= 0.0) continue;
    float q = asin(clamp(blockers[i].w / bl, 0.0, 1.0));
    float separation = atan(length(cross(s / sl, b / bl)), dot(s / sl, b / bl));
    v *= 1.0 - overlap(r, q, separation) / max(1.0e-12, 3.14159265 * r * r);
  }
  return clamp(v, 0.0, 1.0);
}
vec4 surfaceSample(vec2 p) {
  float d = dot(p, p);
  if (d > 1.0) return vec4(0.0);
  vec3 n = vec3(p, sqrt(max(0.0, 1.0 - d)));
  float mu = max(0.0, dot(n, light));
  float reflected = mix(mu, mu / max(0.025, mu + n.z), scatteringLaw);
  float illumination = emissive > 0.5 ? 1.0 - 0.35 * (1.0 - n.z) : reflected * visibility(n);
  // Generic line-of-sight sphere intersection; also covers solar occultation.
  if (blockerCount > 0) {
    vec3 viewing = observerCenter - n;
    float viewingLength = length(viewing);
    vec3 ray = viewing / viewingLength;
    for (int i = 0; i < __BLOCKER_CAPACITY__; i++) {
      if (i >= blockerCount) break;
      vec3 b = blockers[i].xyz - n;
      float along = dot(b, ray);
      if (along > 0.0 && along < viewingLength && length(cross(b, ray)) < blockers[i].w)
        return vec4(0.0);
    }
  }
  float ca = poleRotation.x,
    sa = poleRotation.y;
  vec3 mapN = vec3(ca * n.x - sa * n.y, sa * n.x + ca * n.y, n.z);
  vec2 surfaceUv = vec2(atan(mapN.x, mapN.z) / 6.2831853 + 0.5, asin(mapN.y) / 3.14159265 + 0.5);
  vec3 surface = hasAlbedo > 0.5 ? texture2D(albedo, surfaceUv).rgb : color;
  return vec4(
    surface * (illumination * radiance + max(0.0, dot(n, secondaryLight)) * secondaryRadiance),
    1.0
  );
}
void main() {
  vec3 observedRay = skyCameraRay(gl_FragCoord.xy / skyViewport * 2.0 - 1.0);
  float forward = dot(observedRay, skyBodyDirection);
  if (forward <= 0.0) discard;
  vec2 p =
    vec2(dot(observedRay, skyBodyRight), dot(observedRay, skyBodyUp) / verticalScale) /
    (forward * tan(bodyAngularRadius));
  if (abs(p.x) > 1.05 || abs(p.y) > 1.05) discard;
  vec4 integrated = vec4(0.0);
  vec2 dx = dFdx(p),
    dy = dFdy(p);
  // Pixel integration resolves narrow crescents at their true angular size.
  // Large discs only supersample limb/terminator pixels to bound GPU work.
  float limb = abs(dot(p, p) - 1.0);
  float mu = dot(vec3(p, sqrt(max(0.0, 1.0 - dot(p, p)))), light);
  float footprint = max(length(dx), length(dy));
  if (radiusPixels < 8.0 || limb < footprint * 3.0 || abs(mu) < footprint * 3.0) {
    for (int y = 0; y < 4; y++)
      for (int x = 0; x < 4; x++) {
        vec2 offset = (vec2(float(x), float(y)) + 0.5) / 4.0 - 0.5;
        integrated += surfaceSample(p + offset.x * dx + offset.y * dy) / 16.0;
      }
  } else integrated = surfaceSample(p);
  if (integrated.a <= 0.0) discard;
  // L_observed = L_atmosphere + T * L_surface. An unlit Moon must retain
  // atmospheric foreground radiance while blocking the stars behind it.
  vec3 foreground = texture2D(skyRadiance, gl_FragCoord.xy / viewportSize).rgb;
  gl_FragColor = vec4(
    foreground +
      integrated.rgb /
        integrated.a *
        transportTransmission(
          normalize(
            bodyTransportDirection +
              (bodyRight * p.x + bodyUp * p.y * verticalScale) * bodyAngularRadius
          )
        ),
    integrated.a * resolved
  );
}
