uniform sampler2D inputField;
uniform vec2 inputSize;
void main() {
  vec2 base = (floor(gl_FragCoord.xy) * 2.0 + 0.5) / inputSize;
  vec2 stepSize = 1.0 / inputSize;
  gl_FragColor =
    (texture2D(inputField, base) +
      texture2D(inputField, base + vec2(stepSize.x, 0.0)) +
      texture2D(inputField, base + vec2(0.0, stepSize.y)) +
      texture2D(inputField, base + stepSize)) *
    0.25;
}
