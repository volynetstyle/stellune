uniform sampler2D scatteringHistory;
uniform int scatteringOrder;
void main() {
  int row = int(floor(gl_FragCoord.y)),
    group = row / 96;
  float h = (float(row % 12) + 0.5) / 12.0 * atmosphereTop,
    sunMu = (float(row % 96 / 12) + 0.5) / 8.0 * 2.0 - 1.0,
    mu = gl_FragCoord.x / 8.0 * 2.0 - 1.0;
  vec3 origin = vec3(0.0, 0.0, 1.0 + h),
    ray = vec3(sqrt(max(0.0, 1.0 - mu * mu)), 0.0, mu),
    sun = vec3(sqrt(max(0.0, 1.0 - sunMu * sunMu)), 0.0, sunMu);
  vec2 outer = rayEllipsoid(origin, ray, vec3(1.0 + atmosphereTop)),
    inner = rayEllipsoid(origin, ray, vec3(1.0));
  float end = inner.x > 0.0 ? min(inner.x, outer.y) : outer.y,
    ds = max(0.0, end) / 12.0;
  vec4 throughput = vec4(1.0),
    radiance = vec4(0.0);
  for (int step = 0; step < 12; step++) {
    vec3 p = origin + ray * (float(step) + 0.5) * ds;
    float altitude = max(0.0, length(p) - 1.0),
      cosine = dot(normalize(p), sun);
    vec4 extinction = vec4(0.0),
      source = vec4(0.0),
      solarT = transmissionLookup(altitude, cosine, group);
    for (int layer = 0; layer < 4; layer++) {
      if (layer >= layerCount) break;
      vec4 e = layerDepth[layer * 3 + group] * densityAt(layer, altitude),
        s = e * layerAlbedo[layer * 3 + group];
      extinction += e;
      source += s * solarT * phaseDensity(dot(sun, ray), layerGeometry[layer].w, layerPhase[layer]);
      if (scatteringOrder > 0)
        for (int incoming = 0; incoming < 4; incoming++) {
          float incomingMu = -1.0 + (float(incoming) + 0.5) / 2.0;
          float phase = 0.0;
          for (int azimuth = 0; azimuth < 2; azimuth++)
            // Both lookup directions point toward their sources; photon travel reverses both.
            phase +=
              phaseDensity(
                incomingMu * mu +
                  sqrt((1.0 - incomingMu * incomingMu) * (1.0 - mu * mu)) *
                    cos(6.28318530718 * (float(azimuth) + 0.5) / 2.0),
                layerGeometry[layer].w,
                layerPhase[layer]
              ) /
              2.0;
          source +=
            s * scatteringLookup(altitude, incomingMu, cosine, group) * phase * 3.14159265359;
        }
    }
    vec4 segment = exp(-extinction * ds),
      integral = segmentIntegral(extinction, ds);
    radiance += throughput * source * integral;
    throughput *= segment;
  }
  gl_FragColor = radiance;
}
