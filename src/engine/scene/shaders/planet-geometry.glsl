// Body-fixed coordinates in units of equatorial radius. A single intersection serves all wavelengths.
uniform vec3 referenceRadii;
uniform float apertureExtent;
uniform vec3 viewRight;
uniform vec3 viewUp;
uniform vec3 viewToward;
uniform sampler2D heightField;
uniform sampler2D heightHierarchy;
uniform vec4 heightLevelRects[16];
uniform int heightLevelCount;
uniform vec2 heightSize;
uniform float heightDatum;
uniform float hasHeight;
uniform vec4 heightMapping;
uniform sampler2D physicalField;
uniform vec2 physicalSize;
uniform float physicalGroups;
uniform vec4 physicalMapping;
uniform float hasPhysicalField;
uniform sampler2D oceanMask;
uniform vec4 oceanMapping;
uniform float hasOceanMask;
vec2 geoUv(vec3 p, vec4 mapping) {
  float latitude = atan(p.z, length(p.xy));
  if (mapping.w > 0.5)
    latitude = atan(sin(latitude), referenceRadii.z * referenceRadii.z * cos(latitude));
  return vec2(
    fract(atan(p.y, p.x) / 6.28318530718 * mapping.x + 0.5 - mapping.z),
    clamp(0.5 + mapping.y * latitude / 3.14159265359, 0.0, 1.0)
  );
}
vec2 rayEllipsoid(vec3 origin, vec3 ray, vec3 radii) {
  vec3 o = origin / radii,
    d = ray / radii;
  float a = dot(d, d),
    b = dot(o, d),
    c = dot(o, o) - 1.0;
  // Closest-approach form avoids subtracting two enormous nearly equal squares for distant blockers.
  vec3 perpendicular = cross(o, d);
  float disc = a - dot(perpendicular, perpendicular);
  if (a <= 0.0 || disc < 0.0) return vec2(-1.0);
  float root = sqrt(disc),
    q = -b - (b >= 0.0 ? root : -root);
  vec2 hits = abs(q) < 1e-20 ? vec2(-b / a) : vec2(q / a, c / q);
  return vec2(min(hits.x, hits.y), max(hits.x, hits.y));
}
float referenceRadius(vec3 p) {
  if (dot(p, p) == 0.0) return min(referenceRadii.x, min(referenceRadii.y, referenceRadii.z));
  vec3 n = normalize(p);
  return inversesqrt(dot(n / referenceRadii, n / referenceRadii));
}
float terrainRadius(vec3 p) {
  return hasHeight > 0.5
    ? heightDatum + texture2D(heightField, geoUv(p, heightMapping)).r
    : referenceRadius(p);
}
float terrainDistance(vec3 p) {
  if (dot(p, p) == 0.0) return -min(referenceRadii.x, min(referenceRadii.y, referenceRadii.z));
  return length(p) - terrainRadius(p);
}
float traceTerrain(vec3 origin, vec3 ray) {
  vec4 topRect = heightLevelRects[max(0, heightLevelCount - 1)];
  vec2 heightRange = texture2D(heightHierarchy, topRect.xy + topRect.zw * 0.5).rg;
  vec2 shell = rayEllipsoid(
    origin,
    ray,
    hasHeight > 0.5
      ? vec3(heightDatum + heightRange.y)
      : referenceRadii
  );
  if (shell.y < 0.0) return -1.0;
  if (hasHeight < 0.5) return shell.x >= 0.0 ? shell.x : shell.y;
  if (heightRange.x == heightRange.y) return shell.x >= 0.0 ? shell.x : shell.y;
  float start = max(0.0, shell.x),
    end = shell.y;
  vec2 inner = rayEllipsoid(origin, ray, vec3(max(1e-6, heightDatum + heightRange.x)));
  if (inner.x > start) end = min(end, inner.x + 1e-5);
  float previous = terrainDistance(origin + ray * start),
    lo = start,
    hi = end;
  bool found = abs(previous) < 1e-7;
  if (found) return start;
  // Fixed sampling is approximate; tile-local bounds do not guarantee a whole ray footprint.
  for (int i = 1; i <= 96; i++) {
    if (found) break;
    float next = mix(start, end, float(i) / 96.0);
    vec3 p = origin + ray * next;
    float current = length(p) - heightDatum;
    if (current >= heightRange.x && current <= heightRange.y) current = terrainDistance(p);
    else current = current > heightRange.y ? current - heightRange.y : current - heightRange.x;
    if (previous * current <= 0.0) {
      lo = mix(start, end, float(i - 1) / 96.0);
      hi = next;
      previous = terrainDistance(origin + ray * lo);
      found = true;
      break;
    }
    previous = current;
  }
  if (!found) return -1.0;
  for (int i = 0; i < 18; i++) {
    float mid = (lo + hi) * 0.5;
    float value = terrainDistance(origin + ray * mid);
    if (previous * value <= 0.0) hi = mid;
    else {
      lo = mid;
      previous = value;
    }
  }
  return (lo + hi) * 0.5;
}
vec3 terrainNormal(vec3 p) {
  if (hasHeight < 0.5) return normalize(p / (referenceRadii * referenceRadii));
  float e = max(1e-6, 0.1 / heightSize.x);
  return normalize(
    vec3(
      terrainDistance(p + vec3(e, 0.0, 0.0)) - terrainDistance(p - vec3(e, 0.0, 0.0)),
      terrainDistance(p + vec3(0.0, e, 0.0)) - terrainDistance(p - vec3(0.0, e, 0.0)),
      terrainDistance(p + vec3(0.0, 0.0, e)) - terrainDistance(p - vec3(0.0, 0.0, e))
    )
  );
}
vec4 physicalSample(vec3 p, int group) {
  vec2 uv = geoUv(p, physicalMapping);
  uv.y = clamp(uv.y, 0.5 / physicalSize.y, 1.0 - 0.5 / physicalSize.y);
  return texture2D(physicalField, vec2(uv.x, (float(group) + uv.y) / physicalGroups));
}
