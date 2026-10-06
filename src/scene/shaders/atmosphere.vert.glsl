// Transforms sky-dome vertices and passes their world-space directions onward.
varying vec3 direction;
void main() {
  direction = normalize((modelMatrix * vec4(position, 0.0)).xyz);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
