// Adaptation of the observer's eye (requires common.wgsl, atmosphere.wgsl). One workgroup.
// The adapting field is the physical sky hemisphere, not the current frame: zooming or turning toward a bright disc
// does not change it. Output (adaptation buffer):
//   [0] exposure applied to the HDR scene, [1] adapted photopic cd/m², [2] adapted scotopic cd/m², [3] MES2 m,
//   [4..7] Sun illuminance at the eye XYZ + visibility, [8..11] Moon likewise, [12] initialized flag,
//   [13] the exposure the cached scene was rendered with, [14..15] chromaticity x, y of the illuminant the eye
//   adapts its colour to (light on a horizontal surface: sky, Sun and Moon).
struct AdaptParams {
  sunDir: vec3f, dt: f32,          // apparent directions, ENU
  moonDir: vec3f, compensation: f32, // exposure compensation, stops
  cascades: vec4f,                 // as in Frame
  eyeHeight: f32, reset: f32,
  fieldWeight: f32,                // 0: the sky hemisphere adapts the eye; 1: the field of view does (an eyepiece)
  sceneRefresh: f32,               // 1 when the scene is rendered this frame: it takes the new exposure
};
@group(1) @binding(0) var<uniform> params: AdaptParams;
@group(1) @binding(1) var skyMapTex: texture_2d<f32>;
@group(1) @binding(2) var<storage, read_write> state: array<f32, 16>;
@group(1) @binding(3) var heights: texture_2d_array<f32>;
@group(1) @binding(4) var<uniform> sources: array<vec4f, 10>; // sun Source (5 vec4), moon Source (5 vec4), as SkySources
@group(1) @binding(5) var sceneFrame: texture_2d<f32>;          // the cached scene, XYZV × state[13]
@group(1) @binding(6) var pointsFrame: texture_2d<f32>;         // last frame's stars and planets, XYZV × state[0]

var<workgroup> sums: array<vec2f, 64>;
var<workgroup> fieldSums: array<vec2f, 64>;
var<workgroup> skyIrradiance: array<vec3f, 64>;

fn terrainAt(xy: vec2f) -> f32 {
  let half = params.cascades.y;
  if (max(abs(xy.x), abs(xy.y)) >= half) { return -1e7; }
  let size = params.cascades.z;
  let p = vec2i((xy + half) / (2.0 * half) * size);
  return textureLoad(heights, clamp(p, vec2i(0), vec2i(i32(size) - 1)), 1u, 0).x - dot(xy, xy) / (2.0 * params.cascades.w);
}
fn visibleFromEye(dir: vec3f) -> f32 {
  if (params.cascades.z < 1.0) { return 1.0; }
  var t = 30.0;
  for (var i = 0u; i < 64u; i++) {
    let p = vec3f(0.0, 0.0, params.eyeHeight) + dir * t;
    if (p.z > 6000.0) { break; }
    if (p.z < terrainAt(p.xy)) { return 0.0; }
    t *= 1.13;
  }
  return 1.0;
}

fn mes2(photopic: f32, scotopic: f32) -> f32 {
  if (0.767 + 0.3334 * log10f(max(scotopic, 1e-12)) <= 0.0) { return 0.0; }
  if (0.767 + 0.3334 * log10f(max(photopic, 1e-12)) >= 1.0) { return 1.0; }
  var lo = 0.0;
  var hi = 1.0;
  for (var i = 0u; i < 30u; i++) {
    let m = 0.5 * (lo + hi);
    let l = (m * photopic + (1.0 - m) * scotopic * 0.402) / (m + (1.0 - m) * 0.402);
    if (l > pow(10.0, (m - 0.767) / 0.3334)) { lo = m; } else { hi = m; }
  }
  return 0.5 * (lo + hi);
}

/** The display key: a bright scene maps to mid-grey; a night scene stays dark (the eye's own adapted response). */
fn displayKey(luminance: f32) -> f32 {
  let x = clamp((log10f(max(luminance, 1e-6)) + 3.5) / (log10f(50.0) + 3.5), 0.0, 1.0);
  return 0.035 * pow(0.18 / 0.035, x);
}

fn sourceIlluminance(dir: vec3f, base: u32) -> vec4f {
  if (dir.z < -0.05) { return vec4f(0.0); }
  let irradiance = S16(sources[base + 1u], sources[base + 2u], sources[base + 3u], sources[base + 4u]);
  // The visible part of the disc above the planet's horizon (a set Sun adds no stray light).
  let t = sourceBeam(atmo.observerRadius, dir.z, sources[base].w);
  let xyzv = toXYZV(sMul(irradiance, t), atmo);
  return vec4f(xyzv.xyz, visibleFromEye(dir));
}

@compute @workgroup_size(64)
fn adapt(@builtin(local_invocation_index) li: u32) {
  let size = textureDimensions(skyMapTex);
  var acc = vec2f(0.0);
  var weight = 0.0;
  var horizontal = vec3f(0.0);
  // 64 × 32 samples over the upper hemisphere, cosine-of-elevation (solid angle) weighted.
  for (var k = li; k < 2048u; k += 64u) {
    let u = (f32(k % 64u) + 0.5) / 64.0;
    let v = (f32(k / 64u) + 0.5) / 64.0; // upper half of the map: v ∈ [0, 0.5)
    let p = vec2u(vec2f(u, v) * vec2f(size));
    let s = 1.0 - 2.0 * v;
    let e = s * s * 0.5 * PI;
    let w = cos(e) * s;
    let x = textureLoad(skyMapTex, p, 0);
    acc += vec2f(x.y, x.w) * w;
    horizontal += x.xyz * w * sin(e);
    weight += w;
  }
  sums[li] = acc / max(weight, 1e-6);
  // Σ w over the hemisphere stands for 2π sr: irradiance on a horizontal surface, XYZ (lux).
  skyIrradiance[li] = horizontal / max(weight, 1e-6) * 2.0 * PI;
  // The field of view: mean luminance of the last frame (64 × 36 samples), in absolute units.
  let frameSize = textureDimensions(sceneFrame);
  var field = vec2f(0.0);
  let sceneScale = 1.0 / max(state[13], 1e-30);
  let pointsScale = 1.0 / max(state[0], 1e-30);
  for (var k = li; k < 2304u; k += 64u) {
    let p = vec2u((vec2f(f32(k % 64u), f32(k / 64u)) + 0.5) / vec2f(64.0, 36.0) * vec2f(frameSize));
    let x = textureLoad(sceneFrame, p, 0) * sceneScale + textureLoad(pointsFrame, p, 0) * pointsScale;
    field += vec2f(x.y, x.w);
  }
  fieldSums[li] = field / 36.0;
  workgroupBarrier();
  if (li != 0u) { return; }
  var goal = vec2f(0.0);
  for (var i = 0u; i < 64u; i++) { goal += sums[i]; }
  goal /= 64.0;
  var fieldMean = vec2f(0.0);
  for (var i = 0u; i < 64u; i++) { fieldMean += fieldSums[i]; }
  fieldMean /= 64.0;
  // Looking into an eyepiece, the field fills the eye: adapt to it (when the last frame exists).
  if (params.reset < 0.5 && state[12] > 0.5 && fieldMean.x > 0.0) {
    goal = exp(mix(log(max(goal, vec2f(1e-6))), log(max(fieldMean, vec2f(1e-6))), params.fieldWeight));
  }
  goal = max(goal, vec2f(1e-6));
  var photopic = goal.x;
  var scotopic = goal.y;
  if (params.reset < 0.5 && state[12] > 0.5) {
    // Temporal adaptation in the log domain; τ = 0.4 s (fast neural part; photochemical dark adaptation is not modelled).
    let a = 1.0 - exp(-params.dt / 0.4);
    photopic = exp(mix(log(state[1]), log(photopic), a));
    scotopic = exp(mix(log(state[2]), log(scotopic), a));
  }
  let m = mes2(photopic, scotopic);
  let mesopic = (m * photopic + (1.0 - m) * scotopic * 0.402) / (m + (1.0 - m) * 0.402);
  state[0] = displayKey(mesopic) / mesopic * exp2(params.compensation);
  state[1] = photopic;
  state[2] = scotopic;
  state[3] = m;
  let sun = sourceIlluminance(params.sunDir, 0u);
  let moon = sourceIlluminance(params.moonDir, 5u);
  state[4] = sun.x; state[5] = sun.y; state[6] = sun.z; state[7] = sun.w;
  state[8] = moon.x; state[9] = moon.y; state[10] = moon.z; state[11] = moon.w;
  // The colour of the illuminant: sky light on the ground plus the direct Sun and Moon where they are seen.
  var illuminant = vec3f(0.0);
  for (var i = 0u; i < 64u; i++) { illuminant += skyIrradiance[i]; }
  illuminant = illuminant / 64.0 + sun.xyz * max(params.sunDir.z, 0.0) * sun.w + moon.xyz * max(params.moonDir.z, 0.0) * moon.w;
  let white = illuminant.xy / max(illuminant.x + illuminant.y + illuminant.z, 1e-30);
  if (params.reset < 0.5 && state[12] > 0.5 && state[15] > 0.0) {
    // Chromatic adaptation is slower than light adaptation: τ ≈ 3 s.
    let b = 1.0 - exp(-params.dt / 3.0);
    state[14] = mix(state[14], white.x, b);
    state[15] = mix(state[15], white.y, b);
  } else {
    state[14] = white.x;
    state[15] = white.y;
  }
  state[12] = 1.0;
  if (params.sceneRefresh > 0.5 || state[13] <= 0.0) { state[13] = state[0]; }
}
