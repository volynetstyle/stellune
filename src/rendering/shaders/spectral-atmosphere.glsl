// All distances are km, coefficients km^-1, optical depths and transmission dimensionless.
uniform float planetRadius;
uniform float atmosphereHeight;
#define ATM_R planetRadius
#define ATM_TOP (planetRadius + atmosphereHeight)
const float ATM_PI = 3.14159265359;
uniform float molecularScaleHeight;
uniform float aerosolScaleHeight;
uniform vec4 aerosolAlbedo[3];
uniform vec4 aerosolG[3];
uniform vec4 betaRayleigh[3];
uniform vec4 betaAerosol[3];
uniform vec4 betaOzone[3];
uniform sampler2D transmittance0;
uniform sampler2D transmittance1;
uniform sampler2D transmittance2;
float atmosphereDistance(float r, float mu) {
  return max(0.0, -r * mu + sqrt(max(0.0, r * r * mu * mu + (ATM_TOP - r) * (ATM_TOP + r))));
}
bool atmosphereGround(float r, float mu) {
  return mu < 0.0 && r * r * mu * mu > (r - ATM_R) * (r + ATM_R);
}
vec3 atmosphereDensity(float h) {
  return vec3(
    exp(-max(0.0, h) / molecularScaleHeight),
    exp(-max(0.0, h) / aerosolScaleHeight),
    max(0.0, 1.0 - abs(h - 25.0) / 15.0)
  );
}
vec2 transmissionUv(float r, float mu) {
  float H = sqrt((ATM_TOP - ATM_R) * (ATM_TOP + ATM_R));
  float rho = sqrt(max(0.0, (r - ATM_R) * (r + ATM_R)));
  float dMin = ATM_TOP - r;
  vec2 xy = vec2((atmosphereDistance(r, mu) - dMin) / (rho + H - dMin), rho / H);
  return vec2(0.5 / 256.0, 0.5 / 64.0) + clamp(xy, 0.0, 1.0) * vec2(255.0 / 256.0, 63.0 / 64.0);
}
vec4 transmissionAt(int group, float r, float mu) {
  if (atmosphereGround(r, mu)) return vec4(0.0);
  vec2 uv = transmissionUv(r, mu);
  if (group == 0) return textureLod(transmittance0, uv, 0.0);
  if (group == 1) return textureLod(transmittance1, uv, 0.0);
  return textureLod(transmittance2, uv, 0.0);
}
