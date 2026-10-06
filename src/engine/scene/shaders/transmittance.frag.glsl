varying vec2 uvCoord;
uniform int spectralGroup;
void main() {
  vec2 xy = clamp(
    (uvCoord - vec2(0.5 / 256.0, 0.5 / 64.0)) / vec2(255.0 / 256.0, 63.0 / 64.0),
    0.0,
    1.0
  );
  float H = sqrt((ATM_TOP - ATM_R) * (ATM_TOP + ATM_R));
  float rho = H * xy.y;
  float r = sqrt(rho * rho + ATM_R * ATM_R);
  float d = ATM_TOP - r + xy.x * (rho + H - ATM_TOP + r);
  float mu =
    d == 0.0
      ? 1.0
      : clamp(((ATM_TOP - r) * (ATM_TOP + r) - d * d) / (2.0 * r * d), -1.0, 1.0);
  vec3 columns = vec3(0.0);
  for (int i = 0; i < 256; i++) {
    float a = float(i) / 256.0;
    float b = float(i + 1) / 256.0;
    float s = d * (a * a + b * b) * 0.5;
    float h = sqrt(max(0.0, r * r + s * s + 2.0 * r * mu * s)) - ATM_R;
    columns += atmosphereDensity(h) * d * (b * b - a * a);
  }
  gl_FragColor = exp(
    -(betaRayleigh[spectralGroup] * columns.x +
      betaAerosol[spectralGroup] * columns.y +
      betaOzone[spectralGroup] * columns.z)
  );
}
