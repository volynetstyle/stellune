// Measures sky brightness and ground irradiance, then updates exposure and visual adaptation.
uniform sampler2D skyTexture;
uniform sampler2D exposureHistory;
uniform float deltaSeconds;
uniform float exposureBias;
uniform float exposureLimit;
uniform float initialized;
uniform float sourceGazeRadiance;
uniform float eyeVision;
uniform sampler2D skyView;
float mesopicCoefficient(float photopic, float scotopic) {
  float m = 0.5;
  for (int i = 0; i < 32; i++) {
    float mesopic = (m * photopic + (1.0 - m) * scotopic * 0.402) / (m + (1.0 - m) * 0.402);
    m = clamp(0.767 + 0.3334 * log(max(mesopic, 1e-12)) / log(10.0), 0.0, 1.0);
  }
  return m;
}
void main() {
  float fieldLuminance = 0.0;
  float fieldScotopic = 0.0;
  float diffuseIrradiance = 0.0;
  // Equal-solid-angle hemisphere quadrature: dOmega = dAzimuth * dCosTheta.
  // cosTheta is the Lambertian projection for irradiance on horizontal ground.
  for (int y = 0; y < 4; y++) {
    float mu = (float(y) + 0.5) / 4.0;
    for (int x = 0; x < 8; x++) {
      vec2 uv = (vec2(float(x), float(y)) + 0.5) / vec2(8.0, 4.0);
      fieldLuminance += dot(texture2D(skyTexture, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
      fieldScotopic += texture2D(skyTexture, uv).a;
      vec4 physical = texture2D(skyView, vec2(uv.x, 0.5 + 0.5 * sqrt(mu)));
      diffuseIrradiance += physical.y * mu;
    }
  }
  fieldLuminance /= 32.0;
  fieldScotopic /= 32.0;
  diffuseIrradiance *= 6.28318530718 / 32.0;
  // Meter actual HDR sky, not solar altitude. The night cap preserves darkness.
  float adaptationRadiance = fieldLuminance + sourceGazeRadiance * eyeVision;
  float photopic = mesopicCoefficient(
    adaptationRadiance * 683.0,
    fieldScotopic + sourceGazeRadiance * eyeVision * 683.0
  );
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
  gl_FragColor = vec4(exposure, photopic, diffuseIrradiance, fieldLuminance * 683.0);
}
