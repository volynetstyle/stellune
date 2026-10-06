// Passes the body mesh UVs to the fragment shader and projects the sphere.
varying vec2 uvCoord;
void main() {
  uvCoord = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
