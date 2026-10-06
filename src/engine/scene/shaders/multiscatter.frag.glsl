varying vec2 uvCoord;
uniform int spectralGroup;
uniform int directionCount;
uniform int rayStepCount;
uniform vec4 groundSpectrum[3];
void main() {
  vec2 xy = clamp((uvCoord - vec2(0.5 / 32.0)) / (31.0 / 32.0), 0.0, 1.0);
  float q = xy.x * 2.0 - 1.0;
  float muSun = sign(q) * q * q;
  vec3 sun = vec3(sqrt(max(0.0, 1.0 - muSun * muSun)), muSun, 0.0);
  float r = ATM_R + max(0.002, 100.0 * xy.y * xy.y);
  vec4 meanLight = vec4(0.0),
    meanReturn = vec4(0.0);
  for (int y = 0; y < 4; y++) {
    if (y >= directionCount) break;
    float mu = -1.0 + 2.0 * (float(y) + 0.5) / 4.0;
    for (int x = 0; x < 8; x++) {
      if (x >= directionCount) break;
      float az = 2.0 * ATM_PI * (float(x) + 0.5) / 8.0;
      vec3 view = vec3(sqrt(1.0 - mu * mu) * cos(az), mu, sqrt(1.0 - mu * mu) * sin(az));
      bool ground = atmosphereGround(r, mu);
      float limit = atmosphereDistance(r, mu);
      if (ground) limit = -r * mu - sqrt(max(0.0, r * r * mu * mu - (r - ATM_R) * (r + ATM_R)));
      vec4 throughput = vec4(1.0),
        radiance = vec4(0.0),
        returned = vec4(0.0);
      float cosine = dot(view, sun);
      float phaseR = 3.0 * (1.0 + cosine * cosine) / (16.0 * ATM_PI);
      vec4 g = aerosolG[spectralGroup];
      vec4 phaseA =
        (vec4(1.0) - g * g) / (4.0 * ATM_PI * pow(vec4(1.0) + g * g - 2.0 * g * cosine, vec4(1.5)));
      for (int i = 0; i < 32; i++) {
        if (i >= rayStepCount) break;
        float a = float(i) / float(rayStepCount),
          b = float(i + 1) / float(rayStepCount);
        float ds = limit * (b * b - a * a);
        vec3 p = vec3(0.0, r, 0.0) + view * limit * (a * a + b * b) * 0.5;
        float radius = length(p);
        vec3 density = atmosphereDensity(radius - ATM_R);
        vec4 br = betaRayleigh[spectralGroup] * density.x;
        vec4 ba = betaAerosol[spectralGroup] * density.y;
        vec4 extinction = br + ba + betaOzone[spectralGroup] * density.z;
        vec4 scattering = br + ba * aerosolAlbedo[spectralGroup];
        vec4 stepT = exp(-extinction * ds);
        vec4 integral = (vec4(1.0) - stepT) / max(extinction, vec4(1e-12));
        integral = mix(
          integral,
          vec4(ds) * (vec4(1.0) - extinction * ds * 0.5),
          step(extinction * ds, vec4(0.001))
        );
        vec4 solarT = transmissionAt(spectralGroup, radius, dot(p / radius, sun));
        radiance +=
          throughput *
          integral *
          solarT *
          (br * phaseR + ba * aerosolAlbedo[spectralGroup] * phaseA);
        returned += throughput * integral * scattering;
        throughput *= stepT;
      }
      if (ground) {
        vec3 p = vec3(0.0, r, 0.0) + view * limit;
        float cosineSun = dot(normalize(p), sun);
        vec4 albedo = groundSpectrum[spectralGroup];
        radiance +=
          throughput *
          albedo *
          max(0.0, cosineSun) *
          transmissionAt(spectralGroup, ATM_R, cosineSun) /
          ATM_PI;
        returned += throughput * albedo;
      }
      meanLight += radiance / 32.0;
      meanReturn += returned / 32.0;
    }
  }
  // Isotropic higher-order closure, L2/(1-f), following Hillaire's approximation.
  gl_FragColor = meanLight / max(vec4(1.0) - meanReturn, vec4(0.001));
}
