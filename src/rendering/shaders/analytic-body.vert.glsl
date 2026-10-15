// Passes the body mesh UVs to the fragment shader and projects the sphere.
varying vec2 uvCoord;
void main() {
  uvCoord = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
