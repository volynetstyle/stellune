// Applies a dark diffuse ground color lit by sky irradiance and direct sunlight.
uniform sampler2D skyMeter;
uniform vec3 directIrradiance;
void main() {
  gl_FragColor = vec4(
    vec3(0.042, 0.051, 0.0432) *
      (vec3(texture2D(skyMeter, vec2(0.5)).b) + directIrradiance) /
      3.14159265,
    1.0
  );
}
