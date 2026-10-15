// Ray-marches the atmosphere to produce a spectral RGB sky-radiance lookup texture.
varying vec2 uvCoord;
uniform vec3 sunDirection;
uniform float sunVisibility;
uniform float sunAngularRadius;
uniform float solarIrradiance;
uniform float enabled;
uniform float observerHeight;
const float R = 6360.0;
const float TOP = 6460.0;
const vec3 betaR = vec3(0.0058, 0.0135, 0.0331);
const vec3 betaO = vec3(0.00065, 0.00188, 0.000085);
vec2 intersection(vec3 o, vec3 d, float r) {
  float b = dot(o, d);
  float h = b * b - dot(o, o) + r * r;
  if (h < 0.0) return vec2(-1.0);
  return vec2(-b - sqrt(h), -b + sqrt(h));
}
vec3 density(vec3 p) {
  float h = max(0.0, length(p) - R);
  return vec3(exp(-h / 8.0), exp(-h / 1.2), max(0.0, 1.0 - abs(h - 25.0) / 15.0));
}
// Fraction of the finite solar disc above the local geometric horizon.
// The horizon is depressed by acos(R / r) for a point at radius r.
float sunDiscVisibility(vec3 p, out vec3 representativeSunDirection) {
  float radius = length(p);
  vec3 up = p / radius;
  float horizonDip = acos(clamp(R / radius, 0.0, 1.0));
  float sunAltitude = asin(clamp(dot(up, sunDirection), -1.0, 1.0));
  float x = (sunAltitude + horizonDip) / max(sunAngularRadius, 0.00001);
  representativeSunDirection = sunDirection;
  if (x <= -1.0) return 0.0;
  if (x >= 1.0) return 1.0;

  float segment = sqrt(max(0.0, 1.0 - x * x));
  float visible = 0.5 + (asin(x) + x * segment) / 3.14159265;
  // Use the visible segment's centroid for optical depth. The disc center ray
  // can still pass through the Earth while its upper limb is already visible.
  float discCentroid =
    2.0 / 3.0 * segment * segment * segment / (3.14159265 * max(visible, 0.00001));
  float representativeAltitude = sunAltitude + sunAngularRadius * discCentroid;
  vec3 horizontalSun = sunDirection - up * dot(up, sunDirection);
  representativeSunDirection =
    normalize(horizontalSun) * cos(representativeAltitude) + up * sin(representativeAltitude);
  return visible;
}
void main() {
  float viewMu = uvCoord.y;
  float azimuth = (uvCoord.x - 0.5) * 6.283185307;
  float horizontal = sqrt(max(0.0, 1.0 - viewMu * viewMu));
  vec3 d = vec3(horizontal * sin(azimuth), viewMu, horizontal * cos(azimuth));
  if (enabled < 0.5) {
    gl_FragColor = vec4(vec3(0.0), 1.0);
    return;
  }
  vec3 origin = vec3(0.0, R + max(0.002, observerHeight), 0.0);
  float limit = intersection(origin, d, TOP).y;
  vec2 ground = intersection(origin, d, R);
  if (ground.x > 0.0) limit = min(limit, ground.x);
  float stepLength = limit / 12.0;
  vec3 optical = vec3(0.0);
  vec3 rayleigh = vec3(0.0);
  vec3 mie = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    vec3 p = origin + d * (float(i) + 0.5) * stepLength;
    vec3 local = density(p) * stepLength;
    optical += local * 0.5;
    vec3 sampleSunDirection;
    float directSunVisibility = sunDiscVisibility(p, sampleSunDirection);
    if (directSunVisibility > 0.0) {
      float solarPath = intersection(p, sampleSunDirection, TOP).y;
      vec3 solarOptical = vec3(0.0);
      for (int j = 0; j < 4; j++) {
        solarOptical +=
          density(p + sampleSunDirection * (float(j) + 0.5) * solarPath / 4.0) * solarPath / 4.0;
      }
      vec3 total = optical + solarOptical;
      vec3 transmittance = exp(-(betaR * total.x + vec3(0.021) * total.y + betaO * total.z));
      rayleigh += transmittance * local.x * directSunVisibility;
      mie += transmittance * local.y * directSunVisibility;
    }
    optical += local * 0.5;
  }
  float mu = dot(d, sunDirection);
  float phaseR = 0.0596831 * (1.0 + mu * mu);
  float g = 0.76;
  float phaseM = (1.0 - g * g) / (12.56637 * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  // ds is dimensionless and the phase functions have units sr^-1.
  // Multiplying by band-integrated solar irradiance gives radiance W/(m^2 sr).
  vec3 scattering =
    solarIrradiance * sunVisibility * (rayleigh * betaR * phaseR + mie * 0.021 * phaseM);
  gl_FragColor = vec4(scattering, 1.0);
}
