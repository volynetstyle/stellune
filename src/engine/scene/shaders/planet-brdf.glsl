uniform int materialKind;
uniform vec4 reflectanceBands[3];
uniform vec4 brdfIso[3];
uniform vec4 brdfVol[3];
uniform vec4 brdfGeo[3];
uniform vec4 hapkeParameters;
uniform float regolithRoughness;
uniform float regolithReference;
uniform vec3 oceanParameters;
uniform vec4 oceanDiffuse[3];
float dielectricFresnel(float cosine, float index) {
  float c = clamp(abs(cosine), 0.0, 1.0),
    t = sqrt(max(0.0, 1.0 - (1.0 - c * c) / (index * index)));
  float s = (c - index * t) / (c + index * t),
    p = (index * c - t) / (index * c + t);
  return (s * s + p * p) * 0.5;
}
vec2 rossLi(float mu0, float mu, float cosPhase) {
  float s0 = sqrt(max(0.0, 1.0 - mu0 * mu0)),
    s = sqrt(max(0.0, 1.0 - mu * mu));
  float cosPhi = s0 * s < 1e-7 ? 1.0 : clamp((cosPhase - mu0 * mu) / (s0 * s), -1.0, 1.0),
    phase = acos(cosPhase);
  float ross = ((1.57079632679 - phase) * cosPhase + sin(phase)) / (mu0 + mu) - 0.78539816339;
  float t0 = s0 / mu0,
    t = s / mu,
    sec = 1.0 / mu0 + 1.0 / mu;
  float distance = max(0.0, t0 * t0 + t * t - 2.0 * t0 * t * cosPhi);
  float overlapAngle = acos(
    clamp(2.0 * sqrt(distance + t0 * t0 * t * t * (1.0 - cosPhi * cosPhi)) / sec, 0.0, 1.0)
  );
  float overlap = (overlapAngle - sin(overlapAngle) * cos(overlapAngle)) * sec / 3.14159265359;
  return vec2(ross, overlap - sec + (1.0 + cosPhase) / (2.0 * mu0 * mu));
}
vec4 evaluateBrdf(vec3 p, vec3 n, vec3 incoming, vec3 outgoing, int group) {
  float mu0 = clamp(dot(n, incoming), 0.0, 1.0),
    mu = clamp(dot(n, outgoing), 0.0, 1.0);
  if (min(mu0, mu) <= 0.0) return vec4(0.0);
  vec4 rho =
    hasPhysicalField > 0.5 && materialKind != 2
      ? physicalSample(p, group)
      : reflectanceBands[group];
  float cosPhase = clamp(dot(incoming, outgoing), -1.0, 1.0);
  vec4 result = rho / 3.14159265359;
  if (materialKind == 1) {
    float g = hapkeParameters.y,
      phase = (1.0 - g * g) / pow(1.0 + 2.0 * g * cosPhase + g * g, 1.5),
      opposition = hapkeParameters.z / (1.0 + tan(acos(cosPhase) * 0.5) / hapkeParameters.w);
    vec4 w = clamp(hapkeParameters.x * rho / regolithReference, 0.0, 1.0),
      gamma = sqrt(1.0 - w);
    vec4 h0 = (1.0 + 2.0 * mu0) / (1.0 + 2.0 * mu0 * gamma),
      h = (1.0 + 2.0 * mu) / (1.0 + 2.0 * mu * gamma);
    float roughness = exp(
      -pow(tan(regolithRoughness), 2.0) *
        ((1.0 - mu0 * mu0) / (mu0 * mu0) + (1.0 - mu * mu) / (mu * mu)) *
        0.5
    );
    result =
      w * ((1.0 + opposition) * phase + h0 * h - 1.0) * roughness / (12.5663706144 * (mu0 + mu));
  } else if (materialKind == 2) {
    vec2 kernels = rossLi(max(1e-6, mu0), max(1e-6, mu), cosPhase);
    vec4 iso = brdfIso[group],
      vol = brdfVol[group],
      geo = brdfGeo[group];
    if (hasPhysicalField > 0.5) {
      for (int band = 0; band < 4; band++) {
        int offset = (group * 4 + band) * 3;
        vec4 a = physicalSample(p, offset / 4),
          b = physicalSample(p, (offset + 1) / 4),
          c = physicalSample(p, (offset + 2) / 4);
        iso[band] = a[offset % 4];
        vol[band] = b[(offset + 1) % 4];
        geo[band] = c[(offset + 2) % 4];
      }
    }
    result = max(vec4(0.0), iso + vol * kernels.x + geo * kernels.y) / 3.14159265359;
  }
  float oceanFraction =
    materialKind == 3
      ? 1.0
      : hasOceanMask > 0.5
        ? texture2D(oceanMask, geoUv(p, oceanMapping)).r
        : 0.0;
  if (oceanFraction > 0.0) {
    vec3 halfVector = normalize(incoming + outgoing);
    float h = max(1e-6, dot(n, halfVector)),
      variance = 0.003 + 0.00512 * oceanParameters.y;
    float distribution =
      exp(-(1.0 - h * h) / (h * h * variance)) / (3.14159265359 * variance * pow(h, 4.0));
    float masking = min(
      1.0,
      min(
        2.0 * h * mu / max(1e-6, dot(outgoing, halfVector)),
        2.0 * h * mu0 / max(1e-6, dot(incoming, halfVector))
      )
    );
    float specular =
      dielectricFresnel(dot(incoming, halfVector), oceanParameters.x) *
      distribution *
      masking /
      (4.0 * mu0 * mu);
    result = mix(
      result,
      oceanDiffuse[group] / 3.14159265359 + vec4(specular),
      clamp(oceanFraction, 0.0, 1.0)
    );
  }
  return result;
}
