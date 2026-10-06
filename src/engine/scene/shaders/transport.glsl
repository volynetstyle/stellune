// Source transport samples the same 12-channel spherical optical LUT as the sky.
uniform float transportEnabled;
uniform float observerRadius;
uniform float planetRadius;
uniform float atmosphereHeight;
uniform sampler2D transmittance0;
uniform sampler2D transmittance1;
uniform sampler2D transmittance2;
uniform vec4 transportWeights[12];
uniform vec4 sourceTransportSpectrum[3];
uniform float transportCloudDepth;
vec2 transportUv(float mu) {
  float r = observerRadius;
  float top = planetRadius + atmosphereHeight;
  float H = sqrt(atmosphereHeight * (2.0 * planetRadius + atmosphereHeight));
  float rho = sqrt(max(0.0, (r - planetRadius) * (r + planetRadius)));
  float d = max(0.0, -r * mu + sqrt(max(0.0, r * r * mu * mu + (top - r) * (top + r))));
  vec2 xy = vec2((d - top + r) / (rho + H - top + r), rho / H);
  return vec2(0.5 / 256.0, 0.5 / 64.0) + clamp(xy, 0.0, 1.0) * vec2(255.0 / 256.0, 63.0 / 64.0);
}
vec3 transportXyzToRgb(vec3 xyz) {
  return vec3(
    dot(xyz, vec3(3.2404542, -1.5371385, -0.4985314)),
    dot(xyz, vec3(-0.969266, 1.8760108, 0.041556)),
    dot(xyz, vec3(0.0556434, -0.2040259, 1.0572252))
  );
}
vec4 transportSpectrumTransmission(int group, vec3 direction) {
  float mu = normalize(direction).y;
  float r = observerRadius;
  if (
    transportEnabled > 0.5 &&
    mu < 0.0 &&
    r * r * mu * mu > (r - planetRadius) * (r + planetRadius)
  )
    return vec4(0.0);
  vec2 uv = transportUv(mu);
  vec4 result = vec4(1.0);
  if (transportEnabled > 0.5)
    result =
      group == 0
        ? texture2D(transmittance0, uv)
        : group == 1
          ? texture2D(transmittance1, uv)
          : texture2D(transmittance2, uv);
  return result * (transportEnabled > 0.5 ? exp(-transportCloudDepth / max(0.05, abs(mu))) : 1.0);
}
vec3 transmittedSpectrumRgb(vec4 s0, vec4 s1, vec4 s2, vec3 direction) {
  vec4 t0 = transportSpectrumTransmission(0, direction),
    t1 = transportSpectrumTransmission(1, direction),
    t2 = transportSpectrumTransmission(2, direction);
  vec3 xyz = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    xyz += s0[i] * t0[i] * transportWeights[i].xyz;
    xyz += s1[i] * t1[i] * transportWeights[i + 4].xyz;
    xyz += s2[i] * t2[i] * transportWeights[i + 8].xyz;
  }
  return max(vec3(0.0), transportXyzToRgb(xyz));
}
vec3 transportTransmission(vec3 direction) {
  vec3 xyz = vec3(0.0);
  for (int group = 0; group < 3; group++)
    for (int i = 0; i < 4; i++)
      xyz += sourceTransportSpectrum[group][i] * transportWeights[group * 4 + i].xyz;
  return transmittedSpectrumRgb(
    sourceTransportSpectrum[0],
    sourceTransportSpectrum[1],
    sourceTransportSpectrum[2],
    direction
  ) /
  max(transportXyzToRgb(xyz), vec3(1e-8));
}
