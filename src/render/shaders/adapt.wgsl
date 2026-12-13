// Adaptation of the observer's eye (requires common.wgsl, atmosphere.wgsl). One workgroup.
// The adapting field is the physical sky hemisphere, not the current frame: zooming or turning toward a bright disc
// does not change it. Output (adaptation buffer):
//   [0] exposure applied to the HDR scene, [1] adapted photopic cd/m², [2] adapted scotopic cd/m², [3] MES2 m,
//   [4..7] Sun illuminance at the eye XYZ + visibility, [8..11] Moon likewise, [12] initialized flag,
//   [13] the exposure the cached scene was rendered with, [14..15] chromaticity x, y of the illuminant the eye
//   adapts its colour to (light on a horizontal surface: sky, Sun and Moon),
//   [16..27] the light of the landscape: XYZV radiance of a unit albedo in each of r, g, b (src/physics/reflectance.ts).
//   [28..30] CAT02 gains (degree weakened with the cones, see below), [31] local lunar exposure, shared by the entire display.
struct AdaptParams {
  sunDir: vec3f, dt: f32,          // apparent directions, ENU
  moonDir: vec3f, moonlight: f32,  // moonlight: 1 when the Sun is down (the Moon lights the ground, as in the sky map)
  landscape: vec4f,                // as in Frame
  reset: f32,
  fieldWeight: f32,                // 0: the sky hemisphere adapts the eye; 1: the field of view does (an eyepiece)
  sceneRefresh: f32,               // 1 when the scene is rendered this frame: it takes the new exposure
  litFraction: f32,
  coneHalf: vec2f,                 // calibration (src/render/display.ts), as display.observer.zw
  mesopic: f32,                    // 1 when mesopic vision is on, as in the display
  pointsRadiance: f32,             // the unit of the last frame's points target, with state[0] (common.wgsl pointsScale)
};
@group(1) @binding(0) var<uniform> params: AdaptParams;
@group(1) @binding(1) var skyMapTex: texture_2d<f32>;
@group(1) @binding(2) var<storage, read_write> state: array<f32, 32>;
@group(1) @binding(3) var<storage, read> horizon: array<f32>;  // src/render/landscape.ts
// Read the current frame, even while the sky map is being rebuilt from an older snapshot.
struct DirectSources { view: array<vec4f, 4>, sun: Source, moon: Source };
@group(1) @binding(4) var<uniform> sources: DirectSources;
@group(1) @binding(5) var sceneFrame: texture_2d<f32>;          // the cached scene, XYZV × state[13]
@group(1) @binding(6) var pointsFrame: texture_2d<f32>;         // last frame's stars and planets, XYZV × state[0] × pointsScale
@group(1) @binding(7) var<storage, read> skySH: array<vec4f, 36>; // sh.wgsl

var<workgroup> sums: array<vec2f, 64>;
var<workgroup> fieldSums: array<vec2f, 64>;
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

/** The display key: a bright scene maps to mid-grey; a night scene stays dark (the eye's own adapted response). */
fn displayKey(luminance: f32) -> f32 {
  let x = clamp((log10f(max(luminance, 1e-6)) + 3.5) / (log10f(50.0) + 3.5), 0.0, 1.0);
  return 0.035 * pow(0.18 / 0.035, x);
}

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
  // The field of view: mean luminance of the last frame (64 × 36 samples), in absolute units.
  let frameSize = textureDimensions(sceneFrame);
  var field = vec2f(0.0);
  let sceneScale = 1.0 / max(state[13], 1e-30);
  let pointsUnit = 1.0 / max(state[0] * pointsScale(state[0], params.pointsRadiance), 1e-30);
  for (var k = li; params.fieldWeight > 0.0 && k < 2304u; k += 64u) {
    let p = vec2u((vec2f(f32(k % 64u), f32(k / 64u)) + 0.5) / vec2f(64.0, 36.0) * vec2f(frameSize));
    let x = textureLoad(sceneFrame, p, 0) * sceneScale + textureLoad(pointsFrame, p, 0) * pointsUnit;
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
  if (params.sceneRefresh > 0.5 || state[13] <= 0.0) { state[13] = sceneExposure(state[0]); }

  // CAT02 von Kries gains for D65, CIECAM02 degree of adaptation at L_A = Y / 5. Adaptation to the illuminant's colour
  // is the cones' own: the degree weakens with the cone-mediated chromatic response of the adapting field (its
  // photopic luminance and colour, coneChroma) unless the adapted state is cone-driven (m), as the display's chroma
  // does for each stimulus. Photopic: unchanged; scotopic: no adaptation left to the cones.
  let x = state[14];
  let y = max(state[15], 1e-12);
  let sceneWhite = cat02(vec3f(x / y, 1.0, (1.0 - x - y) / y));
  let coneDriven = select(1.0, m, params.mesopic > 0.5);
  let cones = 1.0 - (1.0 - coneDriven) * (1.0 - coneChroma(photopic, vec3f(x / y, 1.0, (1.0 - x - y) / y), params.coneHalf));
  let degree = clamp(1.0 - exp((-0.2 * photopic - 42.0) / 92.0) / 3.6, 0.0, 1.0) * cones;
  let gain = degree * cat02(vec3f(0.95047, 1.0, 1.08883)) / max(sceneWhite, vec3f(1e-6)) + (1.0 - degree);
  state[28] = gain.x;
  state[29] = gain.y;
  state[30] = gain.z;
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
