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
vec3 skyCameraRay(vec2 ndc) {
  vec2 plane = ndc * vec2(skyAspect, 1.0) * skyPlaneScale;
  if (skyProjection < 0.5) return normalize(vec3(plane, -1.0));
  float q = dot(plane, plane) * 0.25;
  return vec3(plane, q - 1.0) / (1.0 + q);
}
vec3 skyWorldRay(vec2 pixel) {
  return skyCameraRotation * skyCameraRay(pixel / skyViewport * 2.0 - 1.0);
}
float skyPixelOmega(vec3 viewDirection) {
  float c = -normalize(viewDirection).z;
  float base = 4.0 * skyAspect * skyPlaneScale * skyPlaneScale / (skyViewport.x * skyViewport.y);
  return skyProjection < 0.5
    ? base * pow(max(0.0, c), 3.0)
    : base * pow((1.0 + c) * 0.5, 2.0);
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
