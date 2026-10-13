uniform int layerCount;
uniform vec4 layerGeometry[4]; // base/top/scale height, asymmetry; all lengths in reference radii
uniform vec4 layerDepth[12];
uniform vec4 layerAlbedo[12];
uniform int layerPhase[4];
uniform float atmosphereTop;
uniform sampler2D planetaryTransmission;
uniform sampler2D planetaryScattering;
uniform float multipleEnabled;
uniform sampler2D cloudState0;
uniform sampler2D cloudState1;
uniform vec4 cloudMapping0;
uniform vec4 cloudMapping1;
uniform float cloudFraction;
uniform vec2 cloudAdvection;
uniform int cloudLayer;
uniform float hasCloudState;
float phaseDensity(float cosine, float g, int kind) {
  cosine = clamp(cosine, -1.0, 1.0);
  if (kind == 0) return 3.0 * (1.0 + cosine * cosine) / 50.2654824574;
  return (1.0 - g * g) / (12.5663706144 * pow(1.0 + g * g - 2.0 * g * cosine, 1.5));
}
float densityAt(int layer, float h) {
  vec4 geometry = layerGeometry[layer];
  if (h < geometry.x || h > geometry.y) return 0.0;
  float thickness = (geometry.y - geometry.x) / geometry.z;
  float normalization =
    thickness < 1e-3
      ? thickness * (1.0 - thickness * 0.5 + thickness * thickness / 6.0)
      : 1.0 - exp(-thickness);
  return exp(-(h - geometry.x) / geometry.z) / (geometry.z * normalization);
}
// Stable integral of exp(-extinction*s), including the vacuum limit.
vec4 segmentIntegral(vec4 extinction, float distance) {
  vec4 depth = extinction * distance;
  vec4 integral;
  for (int band = 0; band < 4; band++) {
    float x = depth[band];
    integral[band] =
      x < 1e-3
        ? distance * (1.0 - x * 0.5 + x * x / 6.0)
        : (1.0 - exp(-x)) / extinction[band];
  }
  return integral;
}
float cloudMultiplier(int layer, vec3 p) {
  if (hasCloudState < 0.5 || layer != cloudLayer) return 1.0;
  vec2 uv0 = geoUv(p, cloudMapping0),
    uv1 = geoUv(p, cloudMapping1);
  float a = texture2D(
      cloudState0,
      vec2(fract(uv0.x - cloudAdvection.x * cloudMapping0.x), uv0.y)
    ).r,
    b = texture2D(cloudState1, vec2(fract(uv1.x - cloudAdvection.y * cloudMapping1.x), uv1.y)).r;
  return mix(a, b, cloudFraction);
}
vec4 extinctionAt(vec3 p, int group) {
  float h = max(0.0, length(p) - referenceRadius(p));
  vec4 extinction = vec4(0.0);
  for (int layer = 0; layer < 4; layer++) {
    if (layer >= layerCount) break;
    extinction += layerDepth[layer * 3 + group] * densityAt(layer, h) * cloudMultiplier(layer, p);
  }
  return extinction;
}
vec4 transmissionLookup(float h, float mu, int group) {
  vec2 uv = vec2(
    clamp(mu * 0.5 + 0.5, 0.5 / 64.0, 63.5 / 64.0),
    (float(group) + clamp(h / max(1e-6, atmosphereTop), 0.5 / 16.0, 15.5 / 16.0)) / 3.0
  );
  return texture2D(planetaryTransmission, uv);
}
vec4 mediumSunTransmission(vec3 p, vec3 incoming, int group) {
  if (layerCount == 0) return vec4(1.0);
  float h = max(0.0, length(p) - referenceRadius(p)),
    mu = dot(normalize(p), incoming);
  vec4 result = transmissionLookup(h, mu, group);
  if (hasCloudState > 0.5) {
    float mean = cloudMultiplier(cloudLayer, p);
    vec4 cloudTau = layerDepth[cloudLayer * 3 + group] * (mean - 1.0) / max(0.02, abs(mu));
    for (int band = 0; band < 4; band++) {
      if (result[band] > 0.0) result[band] = exp(min(0.0, log(result[band]) - cloudTau[band]));
    }
  }
  return result;
}
vec4 scatteringLookup(float h, float mu, float sunMu, int group) {
  // Packed altitude × solar cosine × output direction discrete-ordinate field. Manual interpolation avoids inter-slice filtering.
  float s = clamp((sunMu * 0.5 + 0.5) * 8.0 - 0.5, 0.0, 7.0),
    a = clamp(h / max(1e-6, atmosphereTop) * 12.0 - 0.5, 0.0, 11.0);
  float x = clamp(mu * 0.5 + 0.5, 0.5 / 8.0, 7.5 / 8.0),
    s0 = floor(s),
    a0 = floor(a);
  vec4 result = vec4(0.0);
  for (int i = 0; i < 2; i++)
    for (int j = 0; j < 2; j++) {
      float solar = min(7.0, s0 + float(i)),
        altitude = min(11.0, a0 + float(j)),
        y = (float(group) * 96.0 + solar * 12.0 + altitude + 0.5) / 288.0;
      float weight = (i == 0 ? 1.0 - fract(s) : fract(s)) * (j == 0 ? 1.0 - fract(a) : fract(a));
      result += texture2D(planetaryScattering, vec2(x, y)) * weight;
    }
  return result;
}
