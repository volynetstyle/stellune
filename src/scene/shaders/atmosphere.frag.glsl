// Evaluates atmospheric sky radiance for each direction on the sky dome.
varying vec3 direction;
void main() {
  gl_FragColor = vec4(skyRadiance(direction), 1.0);
}
