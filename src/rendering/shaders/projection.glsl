// Shared angular geometry. Screen rays use camera-local +X/+Y/-Z.
uniform float skyProjection;
uniform float skyPlaneScale;
uniform float skyAspect;
uniform vec2 skyViewport;
uniform mat3 skyCameraRotation;
uniform mat3 skyWorldToObject;
uniform vec2 skySpritePixels;
uniform vec2 skySpriteOffset;
uniform vec3 skySpriteCenter;
uniform float skyPointLimit;
uniform float skyCapCosine;
uniform vec3 skyBodyDirection;
uniform vec3 skyBodyRight;
uniform vec3 skyBodyUp;
uniform float skyNaturalZoom;
// skyProjection: 0 perspective, 1 stereographic, 2 certified, 3 natural.
bool skyIsCertified() {
  return skyProjection > 1.5 && skyProjection < 2.5;
}
bool skyIsNatural() {
  return skyProjection > 2.5;
}
// Natural: eye perspective plane <-> stereographic plane, see src/projection/natural.ts.
vec2 skyNaturalToStereo(vec2 p) {
  return p * (2.0 / (skyNaturalZoom * (1.0 + sqrt(1.0 + dot(p, p)))));
}
// (a, b) for cos(theta) = c: perceived magnification is 2k/a, cos(phi) is b/a.
vec2 skyNaturalLocal(float c) {
  float k2 = skyNaturalZoom * skyNaturalZoom;
  float a = 1.0 + c + k2 * (1.0 - c);
  return vec2(a, 1.0 + c - k2 * (1.0 - c));
}
// v0.1 parameters match shared/certifiedProjection.ts. No float32 certificate.
vec2 skyWarpDisk(vec2 u) {
  float r2 = dot(u, u);
  if (r2 >= 1.0) return u;
  vec2 b = u * (1.0 + 0.125 * (1.0 - r2));
  return vec2(b.x + 0.0078125 * b.x * b.y * (1.0 - dot(b, b)), b.y);
}
vec2 skyUnwarpDisk(vec2 p) {
  if (dot(p, p) >= 1.0 || dot(p, p) == 0.0) return p;
  float lo = -1.0,
    hi = 1.0;
  if (p.x != 0.0) {
    for (int i = 0; i < 28; i++) {
      float mid = (lo + hi) * 0.5;
      float warped = mid + 0.0078125 * mid * p.y * (1.0 - mid * mid - p.y * p.y);
      if (warped < p.x) lo = mid;
      else hi = mid;
    }
    p.x = (lo + hi) * 0.5;
  }
  float s = length(p);
  if (s > 1.0) {
    p /= s;
    s = 1.0;
  }
  if (s == 0.0) return vec2(0.0);
  lo = 0.0;
  hi = 1.0;
  for (int i = 0; i < 28; i++) {
    float mid = (lo + hi) * 0.5;
    if (mid * (1.0 + 0.125 * (1.0 - mid * mid)) < s) lo = mid;
    else hi = mid;
  }
  return p * ((lo + hi) * 0.5 / s);
}
float skyWarpDeterminant(vec3 d) {
  float radius = skyPlaneScale * length(vec2(skyAspect, 1.0));
  vec2 u = 2.0 * d.xy / (max(1e-7, 1.0 - d.z) * radius);
  float r2 = dot(u, u);
  if (r2 >= 1.0) return 1.0;
  float b = 1.0 + 0.125 * (1.0 - r2);
  vec2 v = u * b;
  return b * (1.125 - 0.375 * r2) * (1.0 + 0.0078125 * v.y * (1.0 - 3.0 * v.x * v.x - v.y * v.y));
}
// Area-equivalent scalar PSF scale relative to the optical kernel at screen center.
float skyPointMagnification(vec3 viewDirection) {
  if (skyProjection < 0.5) return 1.0;
  vec3 d = normalize(viewDirection);
  if (skyIsNatural()) {
    vec2 ab = skyNaturalLocal(-d.z);
    return 2.0 * sqrt(ab.x / max(1e-21, ab.y * ab.y * ab.y));
  }
  float scale = 2.0 / max(1e-7, 1.0 - d.z);
  return skyIsCertified()
    ? scale * sqrt(skyWarpDeterminant(d)) / 1.125
    : scale;
}
vec3 skyCameraRay(vec2 ndc) {
  vec2 plane = ndc * vec2(skyAspect, 1.0) * skyPlaneScale;
  if (skyProjection < 0.5) return normalize(vec3(plane, -1.0));
  if (skyIsNatural()) plane = skyNaturalToStereo(plane);
  else if (skyIsCertified()) {
    float radius = skyPlaneScale * length(vec2(skyAspect, 1.0));
    plane = skyUnwarpDisk(plane / radius) * radius;
  }
  float q = dot(plane, plane) * 0.25;
  return vec3(plane, q - 1.0) / (1.0 + q);
}
vec3 skyWorldRay(vec2 pixel) {
  return skyCameraRotation * skyCameraRay(pixel / skyViewport * 2.0 - 1.0);
}
float skyPixelOmega(vec3 viewDirection) {
  float c = -normalize(viewDirection).z;
  float base = 4.0 * skyAspect * skyPlaneScale * skyPlaneScale / (skyViewport.x * skyViewport.y);
  if (skyIsNatural()) {
    vec2 ab = skyNaturalLocal(c);
    return base * pow(max(0.0, ab.y), 3.0) / (4.0 * skyNaturalZoom * skyNaturalZoom * ab.x);
  }
  float omega =
    skyProjection < 0.5
      ? base * pow(max(0.0, c), 3.0)
      : base * pow((1.0 + c) * 0.5, 2.0);
  return skyIsCertified()
    ? omega / skyWarpDeterminant(normalize(viewDirection))
    : omega;
}
#ifdef SKY_VERTEX
// A planar chord must never bridge the stereographic antipode through the screen.
bool skySegmentOutside(vec3 a, vec3 b) {
  if (skyProjection < 0.5) return false;
  a = normalize(a);
  b = normalize(b);
  float maximum = max(-a.z, -b.z);
  vec3 normal = cross(a, b);
  float lengthSquared = dot(normal, normal);
  if (lengthSquared > 1e-12) {
    vec3 closest =
      vec3(0.0, 0.0, -1.0) - normal * dot(normal, vec3(0.0, 0.0, -1.0)) / lengthSquared;
    if (dot(closest, closest) > 1e-12) {
      closest = normalize(closest);
      if (dot(cross(a, closest), normal) >= 0.0 && dot(cross(closest, b), normal) >= 0.0)
        maximum = max(maximum, -closest.z);
    }
  }
  return maximum < skyCapCosine;
}
vec4 skyProject(vec4 viewPosition) {
  if (skyProjection < 0.5) return projectionMatrix * viewPosition;
  vec3 d = normalize(viewPosition.xyz);
  float denominator = 1.0 - d.z;
  if (denominator < 1e-7) return vec4(4.0, 4.0, 0.0, 1.0);
  if (skyIsNatural()) {
    // Homogeneous eye-plane point: w = cos(phi) up to a positive factor, so directions beyond
    // the eye's 90-degree cone are clipped by the rasterizer like a perspective near plane.
    vec2 s = 2.0 * d.xy / denominator;
    float h = 0.5 * skyNaturalZoom;
    return vec4(
      skyNaturalZoom * s / (skyPlaneScale * vec2(skyAspect, 1.0)),
      0.0,
      1.0 - h * h * dot(s, s)
    );
  }
  if (skyIsCertified()) {
    float diagonal = length(vec2(skyAspect, 1.0));
    vec2 u = 2.0 * d.xy / (denominator * skyPlaneScale * diagonal);
    return vec4(skyWarpDisk(u) * diagonal / vec2(skyAspect, 1.0), 0.0, 1.0);
  }
  return vec4(2.0 * d.xy / (denominator * skyPlaneScale * vec2(skyAspect, 1.0)), 0.0, 1.0);
}
vec4 skyBillboard(vec4 center, vec2 position, vec2 anchor) {
  vec4 projected = skyProject(center);
  projected.z = 0.0; // Labels and selection markers have no physical near-plane distance.
  // Screen billboards stay readable when the astronomical frame rolls.
  projected.xy +=
    ((position - (anchor - 0.5)) * skySpritePixels + skySpriteOffset) *
    2.0 /
    skyViewport *
    projected.w;
  return projected;
}
#endif
