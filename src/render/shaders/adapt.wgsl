// Adaptation of the observer's eye (requires common.wgsl, atmosphere.wgsl). One workgroup.
// The eye knows no planet and no field of view, only the light on its retina and its own last state. To the naked eye
// the adapting field is the physical sky hemisphere, not the current frame: turning toward a bright disc does not
// change it. Magnification pushes that view off the retina and puts the frame in its place (meter.wgsl).
// Output (adaptation buffer):
//   [0] exposure applied to the HDR scene, [1] adapted photopic cd/m², [2] adapted scotopic cd/m², [3] MES2 m,
//   [4..7] Sun illuminance at the eye XYZ + visibility, [8..11] Moon likewise, [12] initialized flag,
//   [13] the exposure the cached scene was rendered with, [14..15] chromaticity x, y of the light that the eye adapts its
//   colour to now (surroundings: light on a horizontal surface from sky, Sun and Moon; in an eyepiece the field),
//   [16..27] the light of the landscape: XYZV radiance of a unit albedo in each of r, g, b (src/physics/reflectance.ts).
//   [28..30] CAT02 gains in effect, [31] local lunar exposure, shared by the entire display,
//   [32..34] and [35..37] the fast and the slow part of the gains: the eye's own memory of the light before.
struct AdaptParams {
  sunDir: vec3f, dt: f32,          // apparent directions, ENU
  moonDir: vec3f, moonlight: f32,  // moonlight: 1 when the Sun is down (the Moon lights the ground, as in the sky map)
  landscape: vec4f,                // as in Frame
  reset: f32,
  surroundings: f32,               // the share of the naked eye's view still on the retina, 1 / magnification², at most 1
  sceneRefresh: f32,               // 1 when the scene is rendered this frame: it takes the new exposure
  litFraction: f32,
  coneHalf: vec2f,                 // calibration (src/render/display.ts), as display.observer.zw
  mesopic: f32,                    // 1 when mesopic vision is on, as in the display
  fieldSums: u32,                  // how many sums of the field meter.wgsl wrote, zero when the field is not metered
};
@group(1) @binding(0) var<uniform> params: AdaptParams;
@group(1) @binding(1) var skyMapTex: texture_2d<f32>;
@group(1) @binding(2) var<storage, read_write> state: array<f32, 40>;
@group(1) @binding(3) var<storage, read> horizon: array<f32>;  // src/render/landscape.ts
// Read the current frame, even while the sky map is being rebuilt from an older snapshot.
struct DirectSources { view: array<vec4f, 4>, sun: Source, moon: Source };
@group(1) @binding(4) var<uniform> sources: DirectSources;
@group(1) @binding(5) var<storage, read> field: array<vec4f>;     // two per sum: Σ La (X, Y, Z)a, Σ La; Σ Va², Σ Va (meter.wgsl)
@group(1) @binding(6) var<storage, read> skySH: array<vec4f, 36>; // sh.wgsl

var<workgroup> sums: array<vec2f, 64>;
var<workgroup> fieldParts: array<array<vec4f, 2>, 64>;
var<workgroup> skyIrradiance: array<vec3f, 64>;

/** The visible fraction of a disc of angular radius α above the landscape's horizon at its azimuth. */
fn landscapeVisibility(dir: vec3f, alpha: f32) -> f32 {
  if (params.landscape.w < 0.5) { return 1.0; }
  let bins = u32(params.landscape.z);
  var az = atan2(dir.x, dir.y);
  if (az < 0.0) { az += 2.0 * PI; }
  let h = horizon[min(u32(az / (2.0 * PI) * f32(bins)), bins - 1u)];
  return clamp((asin(clamp(dir.z, -1.0, 1.0)) - h) / (2.0 * max(alpha, 1e-4)) + 0.5, 0.0, 1.0);
}

/** Direct irradiance of a source on a horizontal surface of the landscape, per band. */
fn directOnGround(dir: vec3f, src: Source) -> S16 {
  if (dir.z <= 0.0) { return s16(0.0); }
  let beam = sourceBeam(atmo.observerRadius, dir.z, src.angularRadius);
  return sScale(sMul(src.irradiance, beam), dir.z * landscapeVisibility(dir, src.angularRadius));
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

/**
 * The display key: how light the luminance that the eye is adapted to is shown. Adaptation does not cancel brightness.
 * From 50 cd/m², which is shown mid-grey, the key grows with the cube root of the luminance, as the signal of a fully
 * adapted eye does in CIECAM02 (CIE 159:2004, the luminance-level factor F_L): a bright disc stays brighter than a dim
 * one although each has the eye to itself. Below, a night scene stays dark (a choice of the display, not a measurement).
 */
fn displayKey(luminance: f32) -> f32 {
  let x = clamp((log10f(max(luminance, 1e-6)) + 3.5) / (log10f(50.0) + 3.5), 0.0, 1.0);
  return 0.035 * pow(0.18 / 0.035, x) * pow(max(luminance / 50.0, 1.0), 1.0 / 3.0);
}

/**
 * CAT02 gains of an eye adapted in full to a light, for a display adapted to D65: von Kries with the CIECAM02 degree at
 * L_A = Y / 5. Adaptation to the colour of a light is the cones' own: the degree weakens with their chromatic response
 * to that light (coneChroma) unless the eye's state is cone-driven (m), as the display's chroma does for each stimulus.
 */
fn chromaticGains(xyz: vec3f, luminance: f32, m: f32) -> vec3f {
  if (xyz.y <= 0.0) { return vec3f(1.0); }
  let white = xyz / xyz.y;
  let coneDriven = select(1.0, m, params.mesopic > 0.5);
  let cones = 1.0 - (1.0 - coneDriven) * (1.0 - coneChroma(luminance, white, params.coneHalf));
  let degree = clamp(1.0 - exp((-0.2 * luminance - 42.0) / 92.0) / 3.6, 0.0, 1.0) * cones;
  return degree * cat02(vec3f(0.95047, 1.0, 1.08883)) / max(cat02(white), vec3f(1e-6)) + (1.0 - degree);
}

/**
 * The parts of chromatic adaptation and their half-lives, Rinner & Gegenfurtner (2000), doi:10.1016/S0042-6989(00)00050-X:
 * about 60 % of the change of appearance is there at once, an interaction with the surroundings (here constant: the share
 * of the surroundings on the retina scales it); the rest is the retina's own at the place looked at, a fast and a slow part
 * of equal size, 67 ms and 19.6 s.
 */
const AT_ONCE: f32 = 0.6;
const FAST: f32 = 0.2;
const SLOW: f32 = 0.2;
const FAST_HALF_LIFE: f32 = 0.067;
const SLOW_HALF_LIFE: f32 = 19.6;

fn sourceIlluminance(dir: vec3f, src: Source) -> vec4f {
  if (dir.z < horizonMu(atmo.observerRadius) - src.angularRadius) { return vec4f(0.0); }
  // The visible part of the disc above the planet's horizon (a set Sun adds no stray light).
  let t = sourceBeam(atmo.observerRadius, dir.z, src.angularRadius);
  let xyzv = toXYZV(sMul(src.irradiance, t), atmo);
  return vec4f(xyzv.xyz, landscapeVisibility(dir, src.angularRadius));
}

// The eye sets the display exposure. A cached half-float scene also has to hold the solar
// centre, including V′, even when the observer is still adapted to darkness. Bound all bands
// by transmission at the upper limb and the largest centre/mean ratio (1.400, sources.ts).
fn sceneExposure(exposure: f32) -> f32 {
  let alpha = sources.sun.angularRadius;
  let upper = min(1.0, params.sunDir.z + alpha);
  if (alpha <= 0.0 || upper < horizonMu(atmo.observerRadius)) { return exposure; }
  let t = transmittanceToTop(atmo.observerRadius, upper);
  let e = toXYZV(sMul(t, sources.sun.irradiance), atmo);
  let peak = max(max(e.x, e.y), max(e.z, e.w)) * 1.4 / (PI * sin(alpha) * sin(alpha));
  // Leave room for diffuse light. Binary scaling preserves mantissas of normal values.
  return exposure * exp2(min(0.0, floor(log2(60000.0 / max(peak * exposure, 1e-20)))));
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
  var part = array<vec4f, 2>(vec4f(0.0), vec4f(0.0));
  for (var k = li; k < params.fieldSums; k += 64u) { part[0] += field[2u * k]; part[1] += field[2u * k + 1u]; }
  fieldParts[li] = part;
  workgroupBarrier();
  if (li != 0u) { return; }
  var goal = vec2f(0.0);
  for (var i = 0u; i < 64u; i++) { goal += sums[i]; }
  goal /= 64.0;
  var total = array<vec4f, 2>(vec4f(0.0), vec4f(0.0));
  for (var i = 0u; i < 64u; i++) { total[0] += fieldParts[i][0]; total[1] += fieldParts[i][1]; }
  // What magnification leaves of the surroundings, and the field in their place (when the last frame exists).
  let remembers = params.reset < 0.5 && state[12] > 0.5;
  let magnified = remembers && min(total[0].w, total[1].y) > 0.0;
  let surroundings = select(1.0, params.surroundings, magnified);
  if (magnified) {
    let seen = vec2f(total[0].y / total[0].w, total[1].x / total[1].y);
    goal = exp(mix(log(max(seen, vec2f(1e-6))), log(max(goal, vec2f(1e-6))), surroundings));
  }
  goal = max(goal, vec2f(1e-6));
  var photopic = goal.x;
  var scotopic = goal.y;
  if (remembers) {
    // Temporal adaptation in the log domain; τ = 0.4 s (fast neural part; photochemical dark adaptation is not modelled).
    let a = 1.0 - exp(-params.dt / 0.4);
    photopic = exp(mix(log(state[1]), log(photopic), a));
    scotopic = exp(mix(log(state[2]), log(scotopic), a));
  }
  let m = mes2(photopic, scotopic);
  let mesopic = (m * photopic + (1.0 - m) * scotopic * 0.402) / (m + (1.0 - m) * 0.402);
  state[0] = displayKey(mesopic) / mesopic;
  state[1] = photopic;
  state[2] = scotopic;
  state[3] = m;
  let sun = sourceIlluminance(params.sunDir, sources.sun);
  let moon = sourceIlluminance(params.moonDir, sources.moon);
  state[4] = sun.x; state[5] = sun.y; state[6] = sun.z; state[7] = sun.w;
  state[8] = moon.x; state[9] = moon.y; state[10] = moon.z; state[11] = moon.w;
  // The colour of the illuminant: sky light on the ground plus the direct Sun and Moon where they are seen.
  var illuminant = vec3f(0.0);
  for (var i = 0u; i < 64u; i++) { illuminant += skyIrradiance[i]; }
  illuminant = illuminant / 64.0 + sun.xyz * max(params.sunDir.z, 0.0) * sun.w + moon.xyz * max(params.moonDir.z, 0.0) * moon.w;
  // The light at the place looked at: the surroundings as a white surface returns them, and the field that replaces them.
  var local = illuminant / PI;
  // As two products: a difference would lose a night sky beside a disc a million times brighter.
  if (magnified) { local = local * surroundings + total[0].xyz / total[0].w * (1.0 - surroundings); }
  let white = local.xy / max(local.x + local.y + local.z, 1e-30);
  state[14] = white.x;
  state[15] = white.y;
  // The gains themselves are what adapts and what the eye remembers: light too dim for the cones leaves no trace.
  let lasting = mes2(goal.x, goal.y);
  let around = chromaticGains(illuminant, goal.x, lasting);
  let here = chromaticGains(local, goal.x, lasting);
  var fast = here;
  var slow = here;
  if (remembers) {
    fast = mix(here, vec3f(state[32], state[33], state[34]), exp2(-params.dt / FAST_HALF_LIFE));
    slow = mix(here, vec3f(state[35], state[36], state[37]), exp2(-params.dt / SLOW_HALF_LIFE));
  }
  let gain = AT_ONCE * mix(vec3f(1.0), around, surroundings) + FAST * fast + SLOW * slow;
  for (var c = 0u; c < 3u; c++) {
    state[28u + c] = gain[c];
    state[32u + c] = fast[c];
    state[35u + c] = slow[c];
  }
  state[12] = 1.0;
  if (params.sceneRefresh > 0.5 || state[13] <= 0.0) { state[13] = sceneExposure(state[0]); }

  // Local lunar exposure from illuminance per projected lit solid angle.
  let radius = sin(sources.moon.angularRadius);
  let mean = moon.y / (PI * radius * radius * max(params.litFraction, 0.001));
  state[31] = min(state[0], (1.5 / 3000.0) * pow(3000.0 / max(mean, 50.0), 0.75));

  if (params.landscape.w < 0.5) { return; }

  // The landscape's light: sky irradiance on a horizontal surface from the L2 harmonics (Ramamoorthi & Hanrahan
  // 2001, n = up), plus the Sun and, while it is down, the Moon where the eye sees them. Lambertian radiance E/π of
  // each albedo basis, so a texel's radiance is r·[16..19] + g·[20..23] + b·[24..27]. Shadows of the landscape on
  // itself are not modelled: the eye's own view of the source stands for the whole ground.
  var e = sAdd(sAdd(sScale(S16(skySH[0], skySH[1], skySH[2], skySH[3]), 0.282095 * PI),
                    sScale(S16(skySH[8], skySH[9], skySH[10], skySH[11]), 0.488603 * 2.094395)),
               sScale(S16(skySH[24], skySH[25], skySH[26], skySH[27]), 0.315392 * 2.0 * 0.785398));
  e = sAdd(sMax(e, 0.0), directOnGround(params.sunDir, sources.sun));
  if (params.moonlight > 0.5) { e = sAdd(e, directOnGround(params.moonDir, sources.moon)); }
  let radiance = sScale(e, 1.0 / PI);
  let red = toXYZV(sMul(radiance, atmo.reflectanceRed), atmo);
  let blue = toXYZV(sMul(radiance, atmo.reflectanceBlue), atmo);
  let green = toXYZV(radiance, atmo) - red - blue;
  for (var c = 0u; c < 4u; c++) {
    state[16u + c] = red[c];
    state[20u + c] = green[c];
    state[24u + c] = blue[c];
  }
}
