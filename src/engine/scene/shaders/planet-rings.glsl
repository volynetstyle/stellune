uniform float hasRings;
uniform vec3 ringDimensions;
uniform sampler2D ringProfile;
uniform int ringProfileCount;
uniform vec4 ringAlbedo[3];
uniform float ringAsymmetry;
float intersectRing(vec3 origin, vec3 ray) {
  if (hasRings < 0.5 || abs(ray.z) < 1e-10) return -1.0;
  float t = -origin.z / ray.z;
  float r = length((origin + ray * t).xy);
  return t >= 0.0 && r >= ringDimensions.x && r <= ringDimensions.y
    ? t
    : -1.0;
}
float ringDepth(float radius) {
  if (radius < ringDimensions.x || radius > ringDimensions.y) return 0.0;
  int lo = 0,
    hi = ringProfileCount - 1;
  for (int i = 0; i < 16; i++) {
    if (hi - lo <= 1) break;
    int middle = (lo + hi) / 2;
    float r = texelFetch(ringProfile, ivec2(middle, 0), 0).r;
    if (r <= radius) lo = middle;
    else hi = middle;
  }
  vec2 a = texelFetch(ringProfile, ivec2(lo, 0), 0).rg,
    b = texelFetch(ringProfile, ivec2(hi, 0), 0).rg;
  return mix(a.y, b.y, clamp((radius - a.x) / max(1e-8, b.x - a.x), 0.0, 1.0));
}
float ringRayDepth(vec3 origin, vec3 ray) {
  float t = intersectRing(origin, ray);
  if (t >= 0.0)
    return ringDepth(length((origin + ray * t).xy)) /
    max(ringDimensions.z / ringDimensions.y, abs(ray.z));
  if (hasRings < 0.5 || abs(ray.z) > 1e-10 || abs(origin.z) > ringDimensions.z) return 0.0;
  float b = dot(origin.xy, ray.xy),
    disc = b * b - dot(origin.xy, origin.xy) + ringDimensions.y * ringDimensions.y;
  if (disc < 0.0) return 0.0;
  float start = max(0.0, -b - sqrt(disc)),
    end = -b + sqrt(disc),
    tau = 0.0;
  for (int i = 0; i < 32; i++) {
    float r = length((origin + ray * mix(start, end, (float(i) + 0.5) / 32.0)).xy);
    if (r >= ringDimensions.x && r <= ringDimensions.y)
      tau += ringDepth(r) * (end - start) / (64.0 * ringDimensions.z);
  }
  return max(0.0, tau);
}
