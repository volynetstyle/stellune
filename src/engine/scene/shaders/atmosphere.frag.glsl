// One SkyView lookup: radiometric XYZ and scotopic luminance in cd/m².
varying vec3 direction;
uniform sampler2D skyView;
void main() {
  vec3 view = skyWorldRay(gl_FragCoord.xy);
  vec2 uv = vec2(
    atan(view.x, view.z) / 6.28318530718 + 0.5,
    0.5 + 0.5 * sign(view.y) * sqrt(abs(view.y))
  );
  vec4 physical = texture2D(skyView, uv);
  vec3 xyz = physical.xyz;
  vec3 rgb = vec3(
    dot(xyz, vec3(3.2404542, -1.5371385, -0.4985314)),
    dot(xyz, vec3(-0.969266, 1.8760108, 0.041556)),
    dot(xyz, vec3(0.0556434, -0.2040259, 1.0572252))
  );
  gl_FragColor = vec4(max(rgb, vec3(0.0)), physical.w);
}
