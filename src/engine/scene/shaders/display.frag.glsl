// Converts HDR scene radiance to display color with eye adaptation, tone mapping, and dithering.
varying vec2 uvCoord;
uniform sampler2D radiance;
uniform sampler2D skyMeter;
uniform sampler2D physicalSky;
uniform float eyeVision;
uniform float quantizationSteps;
vec3 aces(vec3 x) {
  return clamp(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
  vec3 light = max(vec3(0.0), texture2D(radiance, uvCoord).rgb);
  // Approximate mesopic desaturation, deliberately separate from radiometry.
  vec4 meter = texture2D(skyMeter, vec2(0.5));
  float vision = eyeVision > 0.5 ? meter.g : 1.0;
  float scotopic = max(0.0, dot(light, vec3(-0.702, 1.039, 0.433)));
  vec4 sky = texture2D(physicalSky, uvCoord);
  float sourceScotopic = max(0.0, scotopic - max(0.0, dot(sky.rgb, vec3(-0.702, 1.039, 0.433))));
  scotopic = sky.a / 683.0 + sourceScotopic;
  light = mix(vec3(scotopic), light, vision);
  vec3 mapped = aces(light * meter.r);
  vec3 srgb = mix(
    mapped * 12.92,
    1.055 * pow(mapped, vec3(1.0 / 2.4)) - 0.055,
    step(vec3(0.0031308), mapped)
  );
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  gl_FragColor = vec4(clamp(srgb + noise / max(quantizationSteps, 1.0), 0.0, 1.0), 1.0);
}
