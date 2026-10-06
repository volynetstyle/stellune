uniform vec3 reflectorCenter;
uniform float reflectorRadius;
uniform vec3 sunCenter;
uniform vec4 incidentSpectrum[3];
uniform vec4 reflectorAlbedo[3];
uniform int spectralGroup;
void main() {
  vec2 p = gl_FragCoord.xy / 32.0 * 2.0 - 1.0;
  if (dot(p, p) >= 1.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  vec3 toward = normalize(-reflectorCenter),
    right = normalize(
      cross(toward, abs(toward.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0))
    ),
    up = cross(toward, right),
    normal = right * p.x + up * p.y + toward * sqrt(1.0 - dot(p, p));
  vec3 surfacePoint = reflectorCenter + normal * reflectorRadius,
    light = sunCenter - surfacePoint;
  float cosine = max(0.0, dot(normal, normalize(light))),
    inverseSquare = dot(sunCenter, sunCenter) / dot(light, light);
  gl_FragColor =
    incidentSpectrum[spectralGroup] *
    reflectorAlbedo[spectralGroup] *
    cosine *
    inverseSquare /
    3.14159265359;
}
