// Builds a procedural Milky Way band, clips it at the horizon, and attenuates it through air.
varying vec3 eq;
varying vec3 local;
uniform float opacity;
uniform float ground;
float wave(vec3 p) {
  return sin(p.x * 19.0 + sin(p.y * 24.0)) * sin(p.z * 21.0 + p.y * 13.0);
}
void main() {
  vec3 local = skyWorldRay(gl_FragCoord.xy);
  vec3 eq = normalize(skyWorldToObject * local);
  if (ground > 0.5 && local.y < 0.0) discard;
  vec3 pole = vec3(-0.867666, -0.198076, 0.455984);
  float b = abs(dot(eq, pole));
  float band = exp(-b * b * 220.0);
  float dust = 0.5 + 0.5 * wave(eq * 2.0);
  float center = pow(max(0.0, dot(eq, vec3(-0.054876, -0.873437, -0.483835))), 5.0);
  vec3 light = vec3(0.7, 0.78, 1.0) * 0.000000018 * band * (0.4 + dust) * (1.0 + 2.0 * center);
  gl_FragColor = vec4(light * opacity * transportTransmission(normalize(local)), 1.0);
}
