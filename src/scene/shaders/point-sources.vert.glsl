// Positions point sources and applies atmospheric refraction, extinction, visibility, and scintillation.
attribute float flux;
attribute vec3 sourceColor;
attribute float magnitude;
uniform float psfSize;
uniform float limitingMagnitude;
uniform float atmosphere;
uniform float ground;
uniform float simulationTime;
uniform float refraction;
uniform float scintillation;
uniform float pixelOmega;
varying float sourcePixelOmega;
varying vec3 color;
varying float incomingFlux;
varying float visible;
void main() {
  vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
  float alt = asin(clamp(normalize(p).y, -1.0, 1.0)) * 57.2957795;
  // Bennett refraction: a propagation operation on the observed direction.
  if (atmosphere * refraction > 0.5 && alt > -1.0 && alt < 89.9) {
    float refr = 1.02 / (60.0 * tan((alt + 10.3 / (alt + 5.11)) * 0.0174533));
    float a = (alt + refr) * 0.0174533;
    float az = atan(p.x, -p.z);
    float r = length(p);
    p = vec3(sin(az) * cos(a), sin(a), -cos(az) * cos(a)) * r;
    alt += refr;
  }
  float air =
    1.0 / (max(0.0, sin(alt * 0.0174533)) + 0.50572 * pow(max(0.1, alt + 6.07995), -1.6364));
  air = clamp(air, 1.0, 40.0);
  vec3 transmission = transportTransmission(normalize(p));
  float extinction =
    -2.5 * log(max(0.0001, dot(transmission, vec3(0.2126, 0.7152, 0.0722)))) / log(10.0);
  visible = step(magnitude + extinction, limitingMagnitude) * (ground > 0.5 ? step(0.0, alt) : 1.0);
  float scint =
    1.0 +
    0.035 *
      scintillation *
      atmosphere *
      min(3.0, air) *
      sin(simulationTime * 3.2 + position.x * 0.02) *
      sin(simulationTime * 5.7 + position.z * 0.03);
  color = sourceColor * transmission;
  incomingFlux = flux * scint;
  vec3 viewPosition = (viewMatrix * vec4(p, 1.0)).xyz;
  float cosView = abs(viewPosition.z) / max(0.001, length(viewPosition));
  sourcePixelOmega = pixelOmega * cosView * cosView * cosView;
  gl_PointSize = psfSize;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  if (visible < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
