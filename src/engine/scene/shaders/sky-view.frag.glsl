varying vec2 uvCoord;
uniform float observerHeight;
uniform int viewStepCount;
uniform float multipleScatteringEnabled;
uniform float enabled;
uniform vec3 sourceDirection[2];
uniform float sourceRadius[2];
uniform vec4 sourceSpectrum[6];
uniform sampler2D lunarFlux0;
uniform sampler2D lunarFlux1;
uniform sampler2D lunarFlux2;
uniform float lunarFluxScale;
uniform float lunarFieldEnabled;
vec4 sourceRadianceField(int source, int group) {
  if (source != 1 || lunarFieldEnabled < 0.5) return sourceSpectrum[source * 3 + group];
  vec4 flux =
    group == 0
      ? texture2D(lunarFlux0, vec2(0.5))
      : group == 1
        ? texture2D(lunarFlux1, vec2(0.5))
        : texture2D(lunarFlux2, vec2(0.5));
  return flux * lunarFluxScale;
}
uniform vec4 responseWeights[12];
uniform vec4 airglowSpectrum[3];
uniform vec4 externalSpectrum[3];
uniform vec4 zodiacalSpectrum[3];
uniform sampler2D multiScatter0;
uniform sampler2D multiScatter1;
uniform sampler2D multiScatter2;
uniform float cloudOpticalDepth;
uniform float lightPollutionRadiance;
vec4 multipleAt(int group, float height, float mu) {
  vec2 xy = vec2(0.5 + 0.5 * sign(mu) * sqrt(abs(mu)), sqrt(clamp(height / 100.0, 0.0, 1.0)));
  vec2 uv = vec2(0.5 / 32.0) + xy * (31.0 / 32.0);
  vec4 result = textureLod(multiScatter2, uv, 0.0);
  if (group == 0) result = textureLod(multiScatter0, uv, 0.0);
  if (group == 1) result = textureLod(multiScatter1, uv, 0.0);
  return result;
}
float discVisibility(vec3 p, int source, out vec3 direction) {
  vec3 up = normalize(p);
  float altitude = asin(clamp(dot(up, sourceDirection[source]), -1.0, 1.0));
  float dip = acos(clamp(ATM_R / length(p), 0.0, 1.0));
  float x = (altitude + dip) / max(sourceRadius[source], 1e-6);
  direction = sourceDirection[source];
  if (x <= -1.0) return 0.0;
  if (x >= 1.0) return 1.0;
  float segment = sqrt(1.0 - x * x);
  float visible = 0.5 + (asin(x) + x * segment) / ATM_PI;
  float discCentroid = 2.0 * segment * segment * segment / (3.0 * ATM_PI * max(visible, 1e-6));
  vec3 horizontal = normalize(direction - up * dot(up, direction));
  float representative = altitude + sourceRadius[source] * discCentroid;
  direction = horizontal * cos(representative) + up * sin(representative);
  return visible;
}
void main() {
  if (enabled < 0.5) {
    gl_FragColor = vec4(0.0);
    return;
  }
  float az = (uvCoord.x - 0.5) * 2.0 * ATM_PI;
  float q = uvCoord.y * 2.0 - 1.0;
  float mu = sign(q) * q * q;
  vec3 view = vec3(
    sqrt(max(0.0, 1.0 - mu * mu)) * sin(az),
    mu,
    sqrt(max(0.0, 1.0 - mu * mu)) * cos(az)
  );
  float r = ATM_R + max(0.002, observerHeight);
  bool ground = atmosphereGround(r, mu);
  float limit = atmosphereDistance(r, mu);
  if (ground) limit = -r * mu - sqrt(max(0.0, r * r * mu * mu - (r - ATM_R) * (r + ATM_R)));
  vec4 physical = vec4(0.0);
  for (int group = 0; group < 3; group++) {
    vec4 throughput = vec4(1.0),
      radiance = vec4(0.0);
    for (int i = 0; i < 48; i++) {
      if (i >= viewStepCount) break;
      float a = float(i) / float(viewStepCount),
        b = float(i + 1) / float(viewStepCount);
      float ds = limit * (b * b - a * a);
      vec3 p = vec3(0.0, r, 0.0) + view * limit * (a * a + b * b) * 0.5;
      float radius = length(p),
        height = max(0.0, radius - ATM_R);
      vec3 density = atmosphereDensity(height);
      vec4 br = betaRayleigh[group] * density.x;
      vec4 ba = betaAerosol[group] * density.y;
      vec4 extinction = br + ba + betaOzone[group] * density.z;
      vec4 scattering = br + ba * aerosolAlbedo[group];
      vec4 stepT = exp(-extinction * ds);
      vec4 integral = (vec4(1.0) - stepT) / max(extinction, vec4(1e-12));
      integral = mix(
        integral,
        vec4(ds) * (vec4(1.0) - extinction * ds * 0.5),
        step(extinction * ds, vec4(0.001))
      );
      vec4 emission =
        airglowSpectrum[group] * exp(-0.5 * pow((height - 85.0) / 5.0, 2.0)) / 12.53314;
      vec4 incoming = emission;
      for (int source = 0; source < 2; source++) {
        vec3 representative;
        float visible = discVisibility(p, source, representative);
        vec4 directT =
          visible > 0.0
            ? transmissionAt(group, radius, dot(p / radius, representative)) * visible
            : vec4(0.0);
        float cosine = dot(view, sourceDirection[source]);
        float phaseR = 3.0 * (1.0 + cosine * cosine) / (16.0 * ATM_PI);
        vec4 g = aerosolG[group];
        vec4 phaseA =
          (vec4(1.0) - g * g) /
          (4.0 * ATM_PI * pow(vec4(1.0) + g * g - 2.0 * g * cosine, vec4(1.5)));
        vec4 multi =
          multipleAt(group, height, dot(p / radius, sourceDirection[source])) *
          multipleScatteringEnabled;
        incoming +=
          sourceRadianceField(source, group) *
          (directT * (br * phaseR + ba * aerosolAlbedo[group] * phaseA) + scattering * multi);
      }
      radiance += throughput * integral * incoming;
      throughput *= stepT;
    }
    if (!ground) {
      float elongation = acos(clamp(dot(view, sourceDirection[0]), -1.0, 1.0));
      // Baseline elongation dependence; ecliptic latitude needs a resolved zodiacal map.
      float zodiacalWeight = 0.4 + 1.6 * exp(-elongation / 0.6);
      radiance += throughput * (externalSpectrum[group] + zodiacalSpectrum[group] * zodiacalWeight);
    }
    float cloudT = exp(-cloudOpticalDepth / max(0.05, abs(mu)));
    radiance = radiance * cloudT + vec4(lightPollutionRadiance * (1.0 + 2.0 * (1.0 - abs(mu))));
    for (int channel = 0; channel < 4; channel++)
      physical += radiance[channel] * responseWeights[group * 4 + channel];
  }
  gl_FragColor = physical;
}
