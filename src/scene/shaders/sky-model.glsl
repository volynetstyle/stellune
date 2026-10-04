// Published Schaefer luminance + Preetham/Perez chromaticity equations.
// Independent implementation; units, sources and limits: docs/atmosphere-model.md.
uniform vec3 sunDirection;
uniform vec3 moonDirection;
uniform float sunVisibility;
uniform float moonVisibility;
uniform float moonMagnitude;
uniform float moonIrradiance;
uniform float solarIrradiance;
uniform float enabled;
uniform vec2 calendar;
// Latitude radians, elevation metres, temperature Celsius, humidity percent.
uniform vec4 observer;
uniform float turbidity;
// Negative means use the published climatological clear-sky estimate.
uniform float weatherExtinction;
uniform float weatherActive;
const float SKY_PI = 3.141592653589793;
const float SKY_RAD = SKY_PI / 180.0;
const float V_BAND_LUMINOUS_EFFICACY = 683.0;
const float BRIGHTNESS_TO_CDM2 = (1.0e-5 / SKY_PI) / 1.11e-15;
float tenTo(float x) { return exp(x * 2.302585092994046); }
float skyAirMass(float cosineZenith) {
  float c = max(0.0, cosineZenith);
  return 1.0 / (c + 0.025 * exp(-11.0 * c));
}
float skyExtinction() {
  if (weatherActive > 0.5) return weatherExtinction;
  float season = (calendar.y - 3.0) * SKY_PI / 6.0;
  float humidity = clamp(observer.w * 0.01, 0.001, 0.99);
  float molecularColumn = exp(-observer.y / 8200.0);
  float rayleigh = 0.1066 * molecularColumn;
  float aerosol = 0.1 * exp(-observer.y / 1500.0) *
    pow(1.0 - 0.32 / log(humidity), 1.33) *
    (1.0 + 0.33 * (observer.x >= 0.0 ? 1.0 : -1.0) * sin(season));
  float ozone = 0.031 * molecularColumn *
    (3.0 + 0.4 * (observer.x * cos(season) - cos(3.0 * observer.x))) / 3.0;
  float water = 0.031 * 0.94 * humidity * exp(observer.z / 15.0) * molecularColumn;
  return rayleigh + aerosol + ozone + water;
}
float skyPhase(float separation, float cosineSeparation) {
  return 229086.77 * (1.06 + cosineSeparation * cosineSeparation) +
    tenTo(6.15 - separation * 1.43239) + 18886.28 / (separation * separation);
}
// Solar/twilight, lunar, natural-night components in cd/m^2.
vec3 skyLuminanceComponents(vec3 direction) {
  vec3 view = normalize(vec3(direction.x, abs(direction.y), direction.z));
  float c = clamp(view.y, 0.0, 1.0);
  float k = skyExtinction();
  float transmission = tenTo(-0.4 * k * skyAirMass(c));
  float scattered = 1.0 - transmission;
  float cosSun = clamp(dot(view, sunDirection), -1.0, cos(SKY_RAD));
  float cosMoon = clamp(dot(view, moonDirection), -1.0, cos(SKY_RAD));
  // atan(cross,dot) is stable at coincident and antipodal directions; acos/asin
  // approximations on some GPUs otherwise introduce visible twilight steps.
  float sunSeparation = max(SKY_RAD,atan(length(cross(view,sunDirection)),dot(view,sunDirection)));
  float moonSeparation = max(SKY_RAD,atan(length(cross(view,moonDirection)),dot(view,moonDirection)));
  float sunTransmission = tenTo(-0.4 * k * skyAirMass(sunDirection.y));
  float moonTransmission = tenTo(-0.4 * k * skyAirMass(moonDirection.y));
  float solarPhase = skyPhase(sunSeparation, cosSun) +
    tenTo(6.15 - (sunSeparation + 0.001) * 1.43239) -
    tenTo(6.15 - sunSeparation * 1.43239);
  float daylight = 9.289663e-12 * scattered *
    (solarPhase * sunTransmission + 440000.0 * (1.0 - sunTransmission));
  float sunAltitude = atan(sunDirection.y,length(sunDirection.xz));
  float twilightExponent = -6.724 + 22.918312 * sunAltitude +
    0.063661977 * atan(length(view.xz),c) / max(k, 0.05);
  float twilight = tenTo(clamp(twilightExponent, -32.0, 12.0)) *
    (1.7453293 / sunSeparation) * scattered;
  float solar = min(daylight, twilight) * clamp(sunVisibility, 0.0, 1.0) *
    solarIrradiance / 157.32044743546635;
  float moonAltitude = atan(moonDirection.y,length(moonDirection.xz));
  float lunar = tenTo(-0.4 * (moonMagnitude + 54.32)) * scattered *
    (skyPhase(moonSeparation, cosMoon) * moonTransmission +
     440000.0 * (1.0 - moonTransmission)) *
    clamp(moonAltitude / (15.0 * SKY_RAD), 0.0, 1.0) * moonVisibility;
  float nightZenith = 1.0e-13 + 0.3e-13 * cos(0.57118 * (calendar.x - 1992.0));
  float night = nightZenith * transmission *
    (0.4 + 0.6 / sqrt(0.04 + 0.96 * c * c));
  return max(vec3(0.0), vec3(solar, lunar, night) * BRIGHTNESS_TO_CDM2);
}
float perez(float cosineZenith, float gamma, float cosineGamma, vec4 abcd, float e) {
  return (1.0 + abcd.x * exp(abcd.y / max(cosineZenith, 0.00001))) *
    (1.0 + abcd.z * exp(abcd.w * gamma) + e * cosineGamma * cosineGamma);
}
vec2 skyChromaticity(vec3 view) {
  // Preetham is a daylight fit. Extrapolating its zenith polynomial below
  // the horizon produces green/yellow skies. Hold the colour fit at sunset;
  // Schaefer's separate twilight luminance continues following the real Sun.
  vec3 colorSun = vec3(sunDirection.x,max(0.0,sunDirection.y),sunDirection.z);
  colorSun = length(colorSun)>1.0e-6 ? normalize(colorSun) : vec3(0.0,0.0,1.0);
  float theta = atan(length(colorSun.xz),colorSun.y);
  float s2 = theta * theta, s3 = s2 * theta, t = turbidity;
  vec2 zenith = vec2(
    (0.00166*s3 - 0.00375*s2 + 0.00209*theta)*t*t +
    (-0.02903*s3 + 0.06377*s2 - 0.03202*theta + 0.00394)*t +
    (0.11693*s3 - 0.21196*s2 + 0.06052*theta + 0.25886),
    (0.00275*s3 - 0.00610*s2 + 0.00317*theta)*t*t +
    (-0.04214*s3 + 0.08970*s2 - 0.04153*theta + 0.00516)*t +
    (0.15346*s3 - 0.26756*s2 + 0.06670*theta + 0.26688));
  vec4 px = vec4(-0.01925,-0.06651,-0.00041,-0.06409)*t +
    vec4(-0.25922,0.00081,0.21247,-0.89887);
  vec4 py = vec4(-0.01669,-0.09495,-0.00792,-0.04405)*t +
    vec4(-0.26078,0.00921,0.21023,-1.65369);
  float ex = -0.00325*t + 0.04517, ey = -0.01092*t + 0.05291;
  float cosGamma = clamp(dot(view,colorSun),-1.0,1.0);
  float gamma = atan(length(cross(view,colorSun)),cosGamma);
  return zenith * vec2(perez(view.y,gamma,cosGamma,px,ex),
    perez(view.y,gamma,cosGamma,py,ey)) /
    vec2(perez(1.0,theta,colorSun.y,px,ex),perez(1.0,theta,colorSun.y,py,ey));
}
float photopicFraction(float luminance) {
  float t = clamp((log(max(luminance,1.0e-10))/log(10.0)+2.0)/2.6,0.0,1.0);
  return t*t*(3.0-2.0*t);
}
vec3 skyRgbFromChromaticity(vec2 xy) {
  xy = clamp(xy,vec2(0.01),vec2(0.8));
  if (xy.x + xy.y > 0.99) xy *= 0.99/(xy.x+xy.y);
  vec3 xyz = vec3(xy.x/xy.y,1.0,(1.0-xy.x-xy.y)/xy.y);
  vec3 rgb = max(vec3(0.0),mat3(3.2406,-0.9689,0.0557,
    -1.5372,1.8758,-0.2040,-0.4986,0.0415,1.0570)*xyz);
  // Preserve model luminance after gamut clipping, before photometric conversion.
  rgb /= max(dot(rgb,vec3(0.2126,0.7152,0.0722)),1.0e-8);
  return rgb;
}
vec3 skyRadiance(vec3 direction) {
  if (enabled < 0.5) return vec3(0.0);
  vec3 view = normalize(vec3(direction.x,abs(direction.y),direction.z));
  float cloudTau=cloudOpticalDepth(view);
  vec3 directScatter=transportedSource(view,sunDirection,solarIrradiance*sunVisibility,cloudTau)+
    transportedSource(view,moonDirection,moonIrradiance*moonVisibility,cloudTau);
  // Retain the documented empirical twilight closure below the geometric
  // horizon, where a homogeneous-column single-scattering integral is invalid.
  vec3 components=skyLuminanceComponents(view);
  float twilightWeight=1.0-smoothstep(-0.02,0.02,sunDirection.y);
  vec3 twilight=skyRgbFromChromaticity(skyChromaticity(view))*components.x/V_BAND_LUMINOUS_EFFICACY;
  vec3 natural=vec3(components.z/V_BAND_LUMINOUS_EFFICACY);
  return max(vec3(0.0),directScatter+twilight*twilightWeight*exp(-cloudTau)+natural*exp(-cloudTau));
}
