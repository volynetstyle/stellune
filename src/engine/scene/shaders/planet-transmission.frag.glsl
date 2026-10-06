void main() {
  int group = int(floor(gl_FragCoord.y / 16.0));
  float h = mod(gl_FragCoord.y, 16.0) / 16.0 * atmosphereTop,
    mu = gl_FragCoord.x / 64.0 * 2.0 - 1.0;
  vec3 origin = vec3(0.0, 0.0, 1.0 + h),
    ray = vec3(sqrt(max(0.0, 1.0 - mu * mu)), 0.0, mu);
  vec2 outer = rayEllipsoid(origin, ray, vec3(1.0 + atmosphereTop)),
    inner = rayEllipsoid(origin, ray, vec3(1.0));
  if (inner.x > 0.0) {
    gl_FragColor = vec4(0.0);
    return;
  }
  float ds = max(0.0, outer.y) / 32.0;
  vec4 depth = vec4(0.0);
  for (int i = 0; i < 32; i++) {
    float altitude = length(origin + ray * (float(i) + 0.5) * ds) - 1.0;
    for (int layer = 0; layer < 4; layer++) {
      if (layer >= layerCount) break;
      depth += layerDepth[layer * 3 + group] * densityAt(layer, altitude) * ds;
    }
  }
  gl_FragColor = exp(-depth);
}
