// Transforms sky-dome vertices and passes their world-space directions onward.
varying vec3 direction;
void main() {
  direction = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
