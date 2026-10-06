// Measures sky brightness and ground irradiance, then updates exposure and visual adaptation.
uniform sampler2D skyTexture;
uniform sampler2D exposureHistory;
uniform float deltaSeconds;
uniform float exposureBias;
uniform float exposureLimit;
uniform float initialized;
uniform float sourceGazeRadiance;
uniform float eyeVision;
void main() {
  float fieldLuminance = 0.0;
  float diffuseIrradiance = 0.0;
  // Equal-solid-angle hemisphere quadrature: dOmega = dAzimuth * dCosTheta.
  // cosTheta is the Lambertian projection for irradiance on horizontal ground.
  for (int y = 0; y < 4; y++) {
    float mu = (float(y) + 0.5) / 4.0;
    for (int x = 0; x < 8; x++) {
      vec2 uv = (vec2(float(x), float(y)) + 0.5) / vec2(8.0, 4.0);
      fieldLuminance += dot(texture2D(skyTexture, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
      float azimuth = uv.x * 2.0 * SKY_PI;
      float horizontal = sqrt(1.0 - mu * mu);
      vec3 radiance = skyRadiance(vec3(horizontal * sin(azimuth), mu, horizontal * cos(azimuth)));
      diffuseIrradiance += dot(radiance, vec3(0.2126, 0.7152, 0.0722)) * mu;
    }
  }
  fieldLuminance /= 32.0;
  diffuseIrradiance *= 2.0 * SKY_PI / 32.0;
  // Meter actual HDR sky, not solar altitude. The night cap preserves darkness.
  float adaptationRadiance = fieldLuminance + sourceGazeRadiance * eyeVision;
  float photopic = photopicFraction(adaptationRadiance * V_BAND_LUMINOUS_EFFICACY);
  float displayKey = mix(0.006, 0.12, photopic);
  float desired = min(
    exposureLimit,
    clamp(displayKey / max(adaptationRadiance, 1.0e-10), 0.00001, 12000.0) * exp2(exposureBias)
  );
  float previous = max(texture2D(exposureHistory, vec2(0.5)).r, 0.00001);
  // Bright adaptation is faster than dark adaptation. No ocular blur is applied.
  float tau = desired < previous ? 0.4 : 8.0;
  float adaptation = 1.0 - exp(-min(deltaSeconds, 0.25) / tau);
  float exposure =
    initialized > 0.5
      ? exp(mix(log(previous), log(max(desired, 0.00001)), adaptation))
      : desired;
  float previousPhotopic = texture2D(exposureHistory, vec2(0.5)).g;
  photopic = initialized > 0.5 ? mix(previousPhotopic, photopic, adaptation) : photopic;
  gl_FragColor = vec4(
    exposure,
    photopic,
    diffuseIrradiance,
    fieldLuminance * V_BAND_LUMINOUS_EFFICACY
  );
}
