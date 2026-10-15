uniform vec3 solarCenter;
uniform float solarRadius;
uniform vec4 solarBands[3];
uniform vec4 blockers[__BLOCKER_CAPACITY__];
uniform vec4 observerBlockers[__BLOCKER_CAPACITY__];
uniform int blockerCount;
uniform int solarSamples;
uniform int mediumSteps;
uniform float solidSurface;
uniform vec3 secondaryDirection;
uniform vec4 secondaryBands[3];
uniform sampler2D secondaryFlux0;
uniform sampler2D secondaryFlux1;
uniform sampler2D secondaryFlux2;
uniform float secondaryFluxScale;
uniform float secondaryRadius;
int outputGroup;
layout(location = 0) out vec4 spectralOutput0;
layout(location = 1) out vec4 spectralOutput1;
layout(location = 2) out vec4 spectralOutput2;
layout(location = 3) out vec4 coverageOutput;
uniform float observerDistance;
varying vec2 uvCoord;
vec3 solarDirection(vec3 p, int sampleIndex) {
  vec3 offset = solarCenter - p,
    axis = normalize(offset),
    tangent = normalize(cross(axis, abs(axis.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0))),
    bitangent = cross(axis, tangent);
  float radiusSquared = pow(solarRadius / length(offset), 2.0),
    deficit =
      radiusSquared /
      (1.0 + sqrt(max(0.0, 1.0 - radiusSquared))) *
      (float(sampleIndex) + 0.5) /
      float(solarSamples),
    cosine = 1.0 - deficit,
    sine = sqrt(max(0.0, deficit * (2.0 - deficit))),
    phi = float(sampleIndex) * 2.39996322973;
  return axis * cosine + sine * (tangent * cos(phi) + bitangent * sin(phi));
}
float sunlightVisibility(vec3 p, vec3 ray, bool terrainShadow) {
  float sourceDistance = length(solarCenter - p);
  for (int i = 0; i < __BLOCKER_CAPACITY__; i++) {
    if (i >= blockerCount) break;
    vec2 hit = rayEllipsoid(p - blockers[i].xyz, ray, vec3(blockers[i].w));
    if (hit.y > 0.0 && hit.x < sourceDistance) return 0.0;
  }
  if (terrainShadow && traceTerrain(p + ray * 1e-6, ray) > 1e-6) return 0.0;
  return exp(-ringRayDepth(p + ray * 1e-6, ray));
}
void main() {
  vec2 aperture = (uvCoord * 2.0 - 1.0) * apertureExtent;
  float rayStart = min(observerDistance, apertureExtent * 2.0);
  vec3 aperturePoint = viewRight * aperture.x + viewUp * aperture.y;
  // Recenter far rays in body units to preserve float32 precision; near rays start at the actual observer.
  vec3 origin = viewToward * rayStart + aperturePoint * (1.0 - rayStart / observerDistance),
    ray = normalize(aperturePoint / observerDistance - viewToward);
  float surfaceDistance = traceTerrain(origin, ray),
    ringDistance = intersectRing(origin, ray),
    end = surfaceDistance >= 0.0 ? surfaceDistance : 1e20;
  float finalOpacity = 0.0;
  for (int group = 0; group < 3; group++) {
    outputGroup = group;
    vec4 radiance = vec4(0.0);
    float opacity = surfaceDistance >= 0.0 ? 1.0 : 0.0;
    if (surfaceDistance >= 0.0 && solidSurface > 0.5) {
      vec3 p = origin + ray * surfaceDistance,
        n = terrainNormal(p);
      for (int sampleIndex = 0; sampleIndex < solarSamples; sampleIndex++) {
        vec3 incoming = solarDirection(p, sampleIndex);
        float cosine = max(0.0, dot(n, incoming));
        if (cosine > 0.0)
          radiance +=
            evaluateBrdf(p, n, incoming, -ray, outputGroup) *
            solarBands[outputGroup] *
            cosine *
            sunlightVisibility(p, incoming, hasHeight > 0.5) *
            mediumSunTransmission(p, incoming, outputGroup) /
            float(solarSamples);
      }
      // Secondary-source quadrature is independent of the solar material, with finite angular extent.
      for (int sampleIndex = 0; sampleIndex < 4; sampleIndex++) {
        vec3 axis = normalize(secondaryDirection),
          tangent = normalize(
            cross(axis, abs(axis.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0))
          ),
          bitangent = cross(axis, tangent);
        float radius = secondaryRadius * sqrt((float(sampleIndex) + 0.5) / 4.0),
          phi = float(sampleIndex) * 2.39996322973;
        vec3 incoming = normalize(axis + radius * (tangent * cos(phi) + bitangent * sin(phi)));
        vec4 secondary =
          outputGroup == 0
            ? texture2D(secondaryFlux0, vec2(0.5))
            : outputGroup == 1
              ? texture2D(secondaryFlux1, vec2(0.5))
              : texture2D(secondaryFlux2, vec2(0.5));
        radiance +=
          evaluateBrdf(p, n, incoming, -ray, outputGroup) *
          (secondaryBands[outputGroup] + secondary * secondaryFluxScale) *
          max(0.0, dot(n, incoming)) /
          4.0;
      }
    }
    vec2 atmospheric = rayEllipsoid(origin, ray, referenceRadii + vec3(atmosphereTop));
    vec4 throughput = vec4(1.0),
      path = vec4(0.0),
      nearPath = vec4(0.0),
      nearThroughput = vec4(1.0);
    float start = max(0.0, atmospheric.x),
      mediumEnd = min(end, atmospheric.y),
      ds = max(0.0, mediumEnd - start) / float(mediumSteps);
    if (layerCount > 0 && atmospheric.y > start)
      for (int step = 0; step < mediumSteps; step++) {
        vec3 p = origin + ray * (start + (float(step) + 0.5) * ds),
          normal = normalize(p);
        float h = max(0.0, length(p) - referenceRadius(p));
        vec4 extinction = extinctionAt(p, outputGroup),
          source = vec4(0.0);
        for (int sampleIndex = 0; sampleIndex < solarSamples; sampleIndex++) {
          vec3 incoming = solarDirection(p, sampleIndex);
          vec4 solarT = mediumSunTransmission(p, incoming, outputGroup);
          float visibility = sunlightVisibility(p, incoming, false);
          vec2 shadow = rayEllipsoid(p + incoming * 1e-6, incoming, referenceRadii);
          if (shadow.x > 0.0) visibility = 0.0;
          for (int layer = 0; layer < 4; layer++) {
            if (layer >= layerCount) break;
            vec4 scattering =
              layerDepth[layer * 3 + outputGroup] *
              densityAt(layer, h) *
              layerAlbedo[layer * 3 + outputGroup] *
              cloudMultiplier(layer, p);
            source +=
              scattering *
              solarT *
              solarBands[outputGroup] *
              phaseDensity(dot(incoming, ray), layerGeometry[layer].w, layerPhase[layer]) *
              visibility /
              float(solarSamples);
            if (multipleEnabled > 0.5) {
              vec4 diffuse = vec4(0.0);
              for (int angle = 0; angle < 4; angle++)
                diffuse +=
                  scatteringLookup(
                    h,
                    -1.0 + (float(angle) + 0.5) * 0.5,
                    dot(normal, incoming),
                    outputGroup
                  ) /
                  4.0;
              source +=
                scattering * diffuse * solarBands[outputGroup] * visibility / float(solarSamples);
            }
          }
        }
        vec4 segment = exp(-extinction * ds),
          integral = (1.0 - segment) / max(extinction, vec4(1e-8));
        path += throughput * source * integral;
        throughput *= segment;
        if (ringDistance > 0.0 && start + (float(step) + 0.5) * ds < ringDistance) {
          nearPath = path;
          nearThroughput = throughput;
        }
      }
    radiance = throughput * radiance + path;
    if (layerCount > 0 && atmospheric.y > start)
      opacity = max(opacity, 1.0 - dot(throughput, vec4(0.25)));
    if (ringDistance >= 0.0 && ringDistance < end) {
      vec3 p = origin + ray * ringDistance;
      float mu = max(1e-7, abs(ray.z)),
        tau = ringDepth(length(p.xy)),
        transmission = exp(-tau / mu);
      vec4 ringLight = vec4(0.0);
      for (int sampleIndex = 0; sampleIndex < solarSamples; sampleIndex++) {
        vec3 incoming = solarDirection(p, sampleIndex);
        float mu0 = max(1e-7, abs(incoming.z));
        if (traceTerrain(p + incoming * 1e-6, incoming) > 0.0) continue;
        bool sameSide = incoming.z * -ray.z > 0.0;
        float integral = sameSide
          ? (1.0 - exp(-tau * (1.0 / mu + 1.0 / mu0))) / (1.0 + mu / mu0)
          : abs(mu - mu0) < 1e-6
            ? tau * exp(-tau / mu) / mu
            : mu0 * (exp(-tau / mu0) - exp(-tau / mu)) / (mu0 - mu);
        ringLight +=
          solarBands[outputGroup] *
          ringAlbedo[outputGroup] *
          max(0.0, integral) *
          phaseDensity(dot(incoming, ray), ringAsymmetry, 1) /
          float(solarSamples);
      }
      radiance =
        nearPath + transmission * max(vec4(0.0), radiance - nearPath) + nearThroughput * ringLight;
      opacity = 1.0 - (1.0 - opacity) * transmission;
    }
    // Observer occultation is another geometric query, evaluated after body/medium integration.
    // Trace from the observer in observer-relative coordinates. Earth is close to the observer,
    // and subtracting its distant body-fixed centre on the GPU destroys the horizon geometry.
    float visibleDistance =
      observerDistance -
      rayStart +
      (surfaceDistance >= 0.0
        ? surfaceDistance
        : max(0.0, atmospheric.x));
    for (int i = 0; i < __BLOCKER_CAPACITY__; i++) {
      if (i >= blockerCount) break;
      vec2 hit = rayEllipsoid(-observerBlockers[i].xyz, ray, vec3(observerBlockers[i].w));
      if (hit.x > 0.0 && hit.x < visibleDistance) {
        radiance = vec4(0.0);
        opacity = 0.0;
      }
    }
    // Alpha belongs to a dedicated aperture coverage target; no spectral sample is replaced with opacity.
    if (group == 0) spectralOutput0 = max(vec4(0.0), radiance);
    else if (group == 1) spectralOutput1 = max(vec4(0.0), radiance);
    else spectralOutput2 = max(vec4(0.0), radiance);
    finalOpacity = max(finalOpacity, opacity);
  }
  coverageOutput = vec4(finalOpacity);
}
