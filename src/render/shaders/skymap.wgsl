// The sky as seen from the observer, in direction space (requires common.wgsl, atmosphere.wgsl).
// u: azimuth from north toward east; v: elevation, row 0 at the zenith, e = sign(s)·s²·π/2 with s = 1 − 2v, so the
// rows crowd around the horizon where the sky changes fastest. Recomputed only when a source moves or the
// atmosphere changes: the observer never moves.
struct SkySources { sun: Source, moon: Source, rows: vec4u }; // rows: [first, end) of the sky-map band to build
@group(1) @binding(0) var<uniform> sources: SkySources;
@group(1) @binding(1) var skyOut: texture_storage_2d<rgba32float, write>;
@group(1) @binding(2) var spectralOut: texture_storage_2d_array<rgba32float, write>;

fn skyDirection(uv: vec2f) -> vec3f {
  let az = uv.x * 2.0 * PI;
  let s = 1.0 - 2.0 * uv.y;
  let e = sign(s) * s * s * 0.5 * PI;
  return vec3f(sin(az) * cos(e), cos(az) * cos(e), sin(e));
}

fn skyRadiance(dir: vec3f, steps: u32) -> S16 {
  let origin = vec3f(0.0, 0.0, atmo.observerRadius);
  let seg = atmosphereSegment(origin, dir);
  return integrateRay(origin, dir, seg.x, steps, sources.sun, sources.moon, seg.y > 0.5).radiance;
}

@compute @workgroup_size(8, 8)
fn skyMap(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(skyOut);
  let p = vec2u(id.x, id.y + sources.rows.x);
  if (p.x >= size.x || p.y >= min(size.y, sources.rows.y)) { return; }
  let uv = (vec2f(p) + 0.5) / vec2f(size);
  textureStore(skyOut, p, toXYZV(skyRadiance(skyDirection(uv), 32u), atmo));
}

@compute @workgroup_size(8, 8)
fn spectralSky(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(spectralOut);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let l = skyRadiance(skyDirection((vec2f(id.xy) + 0.5) / vec2f(size)), 24u);
  textureStore(spectralOut, id.xy, 0, l.a);
  textureStore(spectralOut, id.xy, 1, l.b);
  textureStore(spectralOut, id.xy, 2, l.c);
  textureStore(spectralOut, id.xy, 3, l.d);
}

// ---- aerial perspective in direction × distance, for the landscape (the observer never moves) ----
// Inscattered light (XYZV) and spectral optical depth from the eye to 32 distances along 128 × 64 directions.
// Elevation rows: e = −s²·π/2 below the horizon and s²·AERIAL_TOP above, s = 2v − 1; distance slice w ends at
// AERIAL_MAX_KM · ((w + 1)/32)². The optical depth is stored as 4 band groups stacked in depth (z = w + 32·group).
@group(1) @binding(3) var aerialInscatterOut: texture_storage_3d<rgba32float, write>;
@group(1) @binding(4) var aerialDepthOut: texture_storage_3d<rgba16float, write>;
const AERIAL_SIZE = vec3u(128u, 64u, 32u);
const AERIAL_MAX_KM = 160.0;
const AERIAL_TOP = 0.6;

@compute @workgroup_size(8, 8)
fn aerial(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= AERIAL_SIZE.x || id.y >= AERIAL_SIZE.y) { return; }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(AERIAL_SIZE.xy);
  let az = uv.x * 2.0 * PI;
  let s = 2.0 * uv.y - 1.0;
  let e = select(s * s * AERIAL_TOP, -s * s * 0.5 * PI, s < 0.0);
  let dir = vec3f(sin(az) * cos(e), cos(az) * cos(e), sin(e));
  let origin = vec3f(0.0, 0.0, atmo.observerRadius);
  var radiance = s16(0.0);
  var opticalDepth = s16(0.0);
  var transmittance = s16(1.0);
  var tPrev = 0.0;
  for (var w = 0u; w < AERIAL_SIZE.z; w++) {
    let tStart = tPrev;
    let x = f32(w + 1u) / f32(AERIAL_SIZE.z);
    let tEnd = AERIAL_MAX_KM * x * x;
    for (var k = 0u; k < 4u; k++) {
      let t = mix(tStart, tEnd, f32(k + 1u) / 4.0);
      let dt = t - tPrev;
      let pos = origin + dir * (tPrev + 0.5 * dt);
      tPrev = t;
      let r = length(pos);
      let m = medium(r);
      let sigmaT = extinction(m);
      let rayleighS = sScale(atmo.rayleigh, m.rayleigh);
      let aerosolS = sScale(atmo.aerosol, m.aerosol * atmo.aerosolAlbedo);
      let source = sAdd(sourceInScatter(pos, r, dir, sources.sun, rayleighS, aerosolS),
                        sourceInScatter(pos, r, dir, sources.moon, rayleighS, aerosolS));
      let emission = sAdd(sScale(atmo.airglow, airglowProfile(r - atmo.bottomRadius)),
                          sScale(sMul(sAdd(rayleighS, aerosolS), atmo.nightDiffuse), 0.5));
      let x = sScale(sigmaT, dt);
      let segT = sExpNeg(x);
      let integ = sScale(sExpIntegral(x), dt);
      radiance = sAdd(radiance, sMul(transmittance, sMul(sAdd(source, emission), integ)));
      transmittance = sMul(transmittance, segT);
      opticalDepth = sAdd(opticalDepth, sScale(sigmaT, dt));
    }
    textureStore(aerialInscatterOut, vec3u(id.xy, w), toXYZV(radiance, atmo));
    textureStore(aerialDepthOut, vec3u(id.xy, w), opticalDepth.a);
    textureStore(aerialDepthOut, vec3u(id.xy, w + 32u), opticalDepth.b);
    textureStore(aerialDepthOut, vec3u(id.xy, w + 64u), opticalDepth.c);
    textureStore(aerialDepthOut, vec3u(id.xy, w + 96u), opticalDepth.d);
  }
}
