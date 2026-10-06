// Shared clear-sky Beer-Lambert transmission model for RGB samples at 620/550/450 nm.
uniform float transportEnabled;
uniform vec3 opticalDepth;
float transportAirMass(float mu) {
  float altitude = asin(clamp(mu, 0.0, 1.0)) * 57.295779513;
  return 1.0 / (max(0.0, mu) + 0.50572 * pow(altitude + 6.07995, -1.6364));
}
vec3 transportTransmission(vec3 direction) {
  if (transportEnabled < 0.5) return vec3(1.0);
  if (direction.y < 0.0) return vec3(0.0);
  return exp(-opticalDepth * transportAirMass(direction.y));
}
