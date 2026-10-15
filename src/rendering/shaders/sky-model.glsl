// Shared analytic sky model: Schaefer/Krisciunas luminance and Preetham/Perez colour.
// Source-only terms are precomputed in sky.ts. No per-pixel ray marching.
uniform vec3 sunDirection;
uniform vec3 moonDirection;
uniform vec3 colorSunDirection;
uniform vec4 solarTerms; // transmission, twilight exponent, visibility/solar distance, extinction
uniform vec3 lunarTerms; // transmission, magnitude/visibility/altitude gain, natural night luminance
uniform vec4 perezX;
uniform vec4 perezY;
uniform vec2 perezE;
uniform vec2 chromaticityScale;
uniform float enabled;
uniform sampler2D skyColor;
uniform float skyColorWeight;
const float SKY_PI = 3.141592653589793;
const float V_BAND_LUMINOUS_EFFICACY = 683.0;
const float BRIGHTNESS_TO_CDM2 = 1.0e-5 / SKY_PI / 1.11e-15;
float tenTo(float x) {
  return exp(x * 2.302585092994046);
}
float skyAirMass(float mu) {
  return 1.0 / (mu + 0.025 * exp(-11.0 * mu));
}
float skySeparation(vec3 view, vec3 source) {
  return max(0.0174532925, atan(length(cross(view, source)), dot(view, source)));
}
float skyPhase(float separation, float cosine, float offset) {
  return 229086.77 * (1.06 + cosine * cosine) +
  tenTo(6.15 - (separation + offset) * 1.43239) +
  18886.28 / (separation * separation);
}
// cd/m^2: solar/twilight, lunar, natural night.
vec3 skyLuminanceComponents(vec3 view) {
  float c = clamp(view.y, 0.0, 1.0);
  float transmission = exp(-0.921034037 * solarTerms.w * skyAirMass(c));
  float scattered = 1.0 - transmission;
  float sunSeparation = skySeparation(view, sunDirection);
  float cosSun = clamp(dot(view, sunDirection), -1.0, 0.999847695);
  float daylight =
    9.289663e-12 *
    scattered *
    (skyPhase(sunSeparation, cosSun, 0.001) * solarTerms.x + 440000.0 * (1.0 - solarTerms.x));
  float twilightExponent =
    solarTerms.y + 0.063661977 * atan(length(view.xz), c) / max(solarTerms.w, 0.05);
  float twilight =
    tenTo(clamp(twilightExponent, -32.0, 12.0)) * 1.7453293 / sunSeparation * scattered;
  float solar = min(daylight, twilight) * solarTerms.z;
  float lunar = 0.0;
  if (lunarTerms.y > 0.0) {
    float moonSeparation = skySeparation(view, moonDirection);
    float cosMoon = clamp(dot(view, moonDirection), -1.0, 0.999847695);
    lunar =
      lunarTerms.y *
      scattered *
      (skyPhase(moonSeparation, cosMoon, 0.0) * lunarTerms.x + 440000.0 * (1.0 - lunarTerms.x));
  }
  float night = lunarTerms.z * transmission * (0.4 + 0.6 / sqrt(0.04 + 0.96 * c * c));
  return max(vec3(0.0), vec3(solar, lunar, night) * BRIGHTNESS_TO_CDM2);
}
float perez(float c, float gamma, float cosine, vec4 p, float e) {
  return (1.0 + p.x * exp(p.y / max(c, 0.00001))) *
  (1.0 + p.z * exp(p.w * gamma) + e * cosine * cosine);
}
vec3 solarSkyColor(vec3 view) {
  float cosine = clamp(dot(view, colorSunDirection), -1.0, 1.0);
  float gamma = atan(length(cross(view, colorSunDirection)), cosine);
  vec2 xy = clamp(
    chromaticityScale *
      vec2(
        perez(view.y, gamma, cosine, perezX, perezE.x),
        perez(view.y, gamma, cosine, perezY, perezE.y)
      ),
    vec2(0.01),
    vec2(0.8)
  );
  if (xy.x + xy.y > 0.99) xy *= 0.99 / (xy.x + xy.y);
  vec3 xyz = vec3(xy.x / xy.y, 1.0, (1.0 - xy.x - xy.y) / xy.y);
  vec3 rgb = max(
    vec3(0.0),
    mat3(
       3.2406, -0.9689,  0.0557,
      -1.5372,  1.8758, -0.204 ,
      -0.4986,  0.0415,  1.057
    ) *
      xyz
  );
  rgb /= max(dot(rgb, vec3(0.2126, 0.7152, 0.0722)), 1.0e-8);
  if (skyColorWeight <= 0.0) return rgb;
  vec2 uv = vec2(atan(view.x, view.z) / 6.283185307 + 0.5, view.y);
  vec3 spherical = texture2D(skyColor, uv).rgb;
  float energy = dot(spherical, vec3(0.2126, 0.7152, 0.0722));
  // Daylight colour polynomials are unsuitable below the horizon. The physical
  // colour LUT preserves the warm low horizon and blue upper twilight sky.
  float weight = skyColorWeight * smoothstep(1.0e-12, 1.0e-9, energy);
  return mix(rgb, spherical / max(energy, 1.0e-12), weight);
}
float photopicFraction(float luminance) {
  float t = clamp((log(max(luminance, 1.0e-10)) / log(10.0) + 2.0) / 2.6, 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
vec3 skyRadiance(vec3 direction) {
  if (enabled < 0.5) return vec3(0.0);
  vec3 view = normalize(vec3(direction.x, abs(direction.y), direction.z));
  vec3 luminance = skyLuminanceComponents(view);
  vec3 solar = luminance.x > 1.0e-8 ? solarSkyColor(view) * luminance.x : vec3(0.0);
  return (solar + vec3(luminance.y + luminance.z)) / V_BAND_LUMINOUS_EFFICACY;
}
