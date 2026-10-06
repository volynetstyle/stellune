uniform sampler2D inputField;
uniform vec2 inputSize;
uniform vec4 sourceRect;
uniform vec2 outputOrigin;
uniform vec2 outputSize;
uniform float baseLevel;
uniform float copyAtlas;
void main() {
  if (copyAtlas > 0.5) {
    gl_FragColor = texture2D(inputField, gl_FragCoord.xy / inputSize);
    return;
  }
  vec2 base = ((gl_FragCoord.xy - outputOrigin - 0.5) * 2.0 + 0.5) / inputSize;
  if (baseLevel > 0.5) {
    ivec2 pixel = ivec2(floor((gl_FragCoord.xy - outputOrigin) / outputSize * inputSize));
    float height = texelFetch(inputField, pixel, 0).r;
    gl_FragColor = vec4(height, height, 0.0, 1.0);
    return;
  }
  vec2 stepSize = 1.0 / inputSize;
  vec2 a = texture2D(inputField, sourceRect.xy + base * sourceRect.zw).rg;
  vec2 b = texture2D(inputField, sourceRect.xy + (base + vec2(stepSize.x, 0.0)) * sourceRect.zw).rg;
  vec2 c = texture2D(inputField, sourceRect.xy + (base + vec2(0.0, stepSize.y)) * sourceRect.zw).rg;
  vec2 d = texture2D(inputField, sourceRect.xy + (base + stepSize) * sourceRect.zw).rg;
  gl_FragColor = vec4(
    min(min(a.x, b.x), min(c.x, d.x)),
    max(max(a.y, b.y), max(c.y, d.y)),
    0.0,
    1.0
  );
}
