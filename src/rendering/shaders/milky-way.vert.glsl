// Passes galactic and local sky directions for Milky Way shading and atmospheric attenuation.
varying vec3 eq;
varying vec3 local;
void main() {
  eq = normalize(position);
  local = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
