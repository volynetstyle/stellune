uniform sampler2D inputField;
uniform vec2 inputSize;
uniform vec4 sourceRect;
uniform vec2 outputOrigin;
uniform vec2 outputSize;
uniform float baseLevel;
uniform float copyAtlas;
vec2 boundsAt(ivec2 pixel) {
  ivec2 origin = ivec2(sourceRect.xy * vec2(textureSize(inputField, 0)) + 0.5);
  return texelFetch(inputField, origin + clamp(pixel, ivec2(0), ivec2(inputSize) - 1), 0).rg;
}
void main() {
  if (copyAtlas > 0.5) {
    gl_FragColor = texture2D(inputField, gl_FragCoord.xy / inputSize);
    return;
  }
  if (baseLevel > 0.5) {
    ivec2 pixel = ivec2(floor((gl_FragCoord.xy - outputOrigin) / outputSize * inputSize));
    float height = texelFetch(inputField, pixel, 0).r;
    gl_FragColor = vec4(height, height, 0.0, 1.0);
    return;
  }
  ivec2 base = ivec2(gl_FragCoord.xy - outputOrigin) * 2;
  vec2 a = boundsAt(base);
  vec2 b = boundsAt(base + ivec2(1, 0));
  vec2 c = boundsAt(base + ivec2(0, 1));
  vec2 d = boundsAt(base + ivec2(1));
  gl_FragColor = vec4(
    min(min(a.x, b.x), min(c.x, d.x)),
    max(max(a.y, b.y), max(c.y, d.y)),
    0.0,
    1.0
  );
}
