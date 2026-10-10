// Applies a dark diffuse ground color lit by sky irradiance and direct sunlight.
uniform sampler2D skyMeter;
uniform vec3 directIrradiance;
uniform vec4 horizonCoefficients;
uniform vec3 horizonHarmonics;
void main() {
  vec3 direction = skyWorldRay(gl_FragCoord.xy);
  float az = atan(direction.x, -direction.z);
  float horizon =
    (horizonCoefficients.x + dot(horizonCoefficients.yzw, sin(az * horizonHarmonics))) *
    0.01745329252;
  if (asin(clamp(direction.y, -1.0, 1.0)) > horizon) discard;
  gl_FragColor = vec4(
    vec3(0.042, 0.051, 0.0432) *
      (vec3(texture2D(skyMeter, vec2(0.5)).b) + directIrradiance) /
      3.14159265,
    1.0
  );
}
