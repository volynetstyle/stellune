// The spectral atmosphere in 16 bands: its medium, what it leaves of the light along the rays that come to the eye,
// sunlight inside it and multiple scattering. The rays and the sunlight are bent by the same air. Light scattered more
// than once comes from a table of its scattering density over height, the source's zenith angle and the view direction
// (lut.wgsl). Requires common.wgsl and these bindings in group 0:
@group(0) @binding(0) var<uniform> atmo: Atmosphere;
@group(0) @binding(1) var profileTex: texture_2d<f32>;        // PROFILE_SAMPLES × 1, rgba32float
@group(0) @binding(2) var rayTex: texture_2d<f32>;           // rayMap in src/physics/refraction.ts, rgba32float
@group(0) @binding(3) var densityTex: texture_3d<f32>;            // J of orders ≥ 2 (multipleDensity), rgba16float
@group(0) @binding(4) var linearSampler: sampler;
@group(0) @binding(5) var groundTex: texture_2d_array<f32>;       // the diffuse irradiance of ground, at sea level and at the eye, 4 layers
@group(0) @binding(6) var sunlightTex: texture_2d_array<f32>;     // light of a source inside the air, 4 layers × rgba16float

// src/physics/sunlight.ts: SUNLIGHT_ANGLES and SUNLIGHT_HEIGHTS, SUNLIGHT_CROWD, SUNLIGHT_SPAN. One more row stands at the eye.
const SUNLIGHT_SIZE = vec2f(128.0, 128.0);
const SUNLIGHT_CROWD = 0.05;
const SUNLIGHT_SPAN = 1.4;
// The multiple-scattering grid: azimuth from the source × the source's zenith cosine (x), the view's zenith angle (y),
// band layer × height (z). Height and source angle are also the grid of the light field in lut.wgsl.
const DENSITY_PHI = 16u;
const DENSITY_MUS = 64u;
const DENSITY_THETA = 32u;
const DENSITY_R = 32u;
// The heights of the source, radians: evenly apart from where nothing is left of its light to past its rising, then
// further and further (by one part in SOURCE_SPREAD for each radian).
const SOURCE_LOW = -0.42;
const SOURCE_EVEN = 0.035;
const SOURCE_SPREAD = 0.087;
const SOURCE_SPAN = SOURCE_EVEN - SOURCE_LOW + SOURCE_SPREAD * log(1.0 + (0.5 * PI - SOURCE_EVEN) / SOURCE_SPREAD);

struct Medium { rayleigh: f32, aerosol: f32, ozone: f32 };

fn medium(r: f32) -> Medium {
  let top = atmo.topRadius - atmo.bottomRadius;
  let h = clamp(r - atmo.bottomRadius, 0.0, top);
  let x = sqrt(h / top) * (atmo.profileSamples - 1.0);
  let i = min(u32(x), u32(atmo.profileSamples) - 2u);
  let f = x - f32(i);
  let p = mix(textureLoad(profileTex, vec2u(i, 0u), 0), textureLoad(profileTex, vec2u(i + 1u, 0u), 0), f);
  return Medium(p.x, p.y, p.z);
}
/**
 * The mean of a constituent's density over a segment from its densities at the ends, exact where it falls
 * exponentially with height along the segment (the aerosol and the air do, on scales of 1 to 8 km). A density at
 * the segment's middle underestimates such a mean by (Δ/H)²/24 of it, 2–4 % per step through the boundary layer.
 */
fn logMean(a: vec3f, b: vec3f) -> vec3f {
  let lo = min(a, b);
  let hi = max(a, b);
  let ratio = hi / max(lo, vec3f(1e-30));
  let mean = (hi - lo) / log(max(ratio, vec3f(1.0)));
  return select(mean, 0.5 * (a + b), (ratio < vec3f(1.001)) | (lo <= vec3f(0.0)));
}
fn meanMedium(a: Medium, b: Medium) -> Medium {
  let m = logMean(vec3f(a.rayleigh, a.aerosol, a.ozone), vec3f(b.rayleigh, b.aerosol, b.ozone));
  return Medium(m.x, m.y, m.z);
}
fn extinction(m: Medium) -> S16 {
  return sAdd(sAdd(sScale(atmo.rayleigh, m.rayleigh), sScale(atmo.aerosol, m.aerosol)), sScale(atmo.ozone, m.ozone));
}

fn texFromUnit(x: f32, n: f32) -> f32 { return 0.5 / n + x * (1.0 - 1.0 / n); }

// ---- the rays that come to the eye ----
/** The coordinate of the tables over their elevation: sign(z)·√|z| of its sine, dense at the horizon. */
fn horizonScale(z: f32) -> f32 { return sign(z) * sqrt(abs(z)); }
const TABLE_BELOW = 0.3; // its least value: −5.2°, the horizon of an eye at 26 km

/** Between the samples of such a table, in f32: the sampler rounds its weights to 1/256. */
fn atElevation(table: texture_2d<f32>, s: f32) -> vec4f {
  let n = textureDimensions(table).x;
  let x = clamp((s + TABLE_BELOW) / (1.0 + TABLE_BELOW), 0.0, 1.0) * f32(n - 1u);
  let i = min(u32(x), n - 2u);
  return mix(textureLoad(table, vec2u(i, 0u), 0), textureLoad(table, vec2u(i + 1u, 0u), 0), x - f32(i));
}
/** What the air leaves of what is seen along the ray at s = horizonScale of its sine; under the horizon, along the lowest. */
fn seenThrough(s: f32) -> S16 {
  let met = atElevation(rayTex, s);
  return sExpNeg(extinction(Medium(met.x, met.y, met.z)));
}
/** What it leaves of all the light of a small source seen there. The air also spreads it: the source is seen flattened. */
fn lightThrough(s: f32) -> S16 {
  let met = atElevation(rayTex, s);
  let left = sExpNeg(extinction(Medium(met.x, met.y, met.z)));
  let wider = sAdd(s16(1.0), sScale(atmo.dispersion, met.w));
  return S16(left.a / wider.a, left.b / wider.b, left.c / wider.c, left.d / wider.d);
}

/** cos of the zenith angle of the geometric horizon of the ground sphere, seen from radius r. */
fn horizonMu(r: f32) -> f32 {
  return -sqrt(max(0.0, 1.0 - (atmo.bottomRadius / r) * (atmo.bottomRadius / r)));
}

// A work item in the scattering passes handles one vec4. Keeping all sixteen bands
// live at every step in two nested integrals spills registers on integrated GPUs.
fn bands4(s: S16, layer: u32) -> vec4f {
  return select(select(s.a, s.b, layer == 1u), select(s.c, s.d, layer == 3u), layer >= 2u);
}

/**
 * Light of a source inside the air at radius r, on a surface that faces it, over its light above the air. mu is the zenith
 * cosine of its true place: the air bends the light on its way and flattens the disc (src/physics/sunlight.ts). The table
 * begins at the edge of the shadow, where the last of the disc goes down, and its angle counts from there.
 */
fn sunlight4(r: f32, mu: f32, layer: u32) -> vec4f {
  let rho = toHorizon(r);
  return sunlightRow(r, rho, mu, rho / toHorizon(atmo.topRadius) * (SUNLIGHT_SIZE.y - 1.0), layer);
}
/** Of the Sun or the Moon at the eye: the whole disc, as much of it as is above the horizon. */
fn eyeLight4(mu: f32, layer: u32) -> vec4f {
  let r = atmo.observerRadius;
  return sunlightRow(r, toHorizon(r), mu, SUNLIGHT_SIZE.y, layer);
}
fn sourceBeam(mu: f32) -> S16 {
  return S16(eyeLight4(mu, 0u), eyeLight4(mu, 1u), eyeLight4(mu, 2u), eyeLight4(mu, 3u));
}
/** From radius r to the geometric horizon of the ground sphere. */
fn toHorizon(r: f32) -> f32 {
  return sqrt(max((r - atmo.bottomRadius) * (r + atmo.bottomRadius), 0.0));
}
fn sunlightRow(r: f32, rho: f32, mu: f32, row: f32, layer: u32) -> vec4f {
  let bottom = atmo.bottomRadius;
  let dip = vec2f(atmo.sunlightDip, sqrt(1.0 - atmo.sunlightDip * atmo.sunlightDip));
  // Sine and cosine of the lowest place from which a source still lights this height.
  let edge = vec2f(-rho * dip.y - bottom * dip.x, bottom * dip.y - rho * dip.x) / r;
  let across = sqrt(max(1.0 - mu * mu, 0.0));
  // Sine of the angle from there up to the source. The tangent of its half is above / (1 + its cosine).
  let above = mu * edge.y - across * edge.x;
  if (above <= 0.0) { return vec4f(0.0); }
  let x = (1.0 + SUNLIGHT_CROWD / SUNLIGHT_SPAN) * above / (above + SUNLIGHT_CROWD * (1.0 + mu * edge.x + across * edge.y));
  let uv = vec2f(texFromUnit(x, SUNLIGHT_SIZE.x), (0.5 + row) / (SUNLIGHT_SIZE.y + 1.0));
  return exp(-textureSampleLevel(sunlightTex, linearSampler, uv, layer, 0.0));
}

// ---- multiple scattering ----
/** Texture coordinate of a source's zenith cosine. */
fn muSUnit(muS: f32) -> f32 {
  let height = asin(clamp(muS, -1.0, 1.0));
  let past = max(height - SOURCE_EVEN, 0.0);
  let even = clamp(height, SOURCE_LOW, SOURCE_EVEN) - SOURCE_LOW;
  return (even + SOURCE_SPREAD * log(1.0 + past / SOURCE_SPREAD)) / SOURCE_SPAN;
}
fn gridMuS(i: u32) -> f32 {
  let along = f32(i) / f32(DENSITY_MUS - 1u) * SOURCE_SPAN;
  let past = max(along - (SOURCE_EVEN - SOURCE_LOW), 0.0);
  return sin(SOURCE_LOW + min(along, SOURCE_EVEN - SOURCE_LOW) + SOURCE_SPREAD * (exp(past / SOURCE_SPREAD) - 1.0));
}
/**
 * The tables hold eighth roots. In twilight the light falls a thousandfold in six degrees, and a straight line between two
 * samples of such a fall lies above it: by an eighth as much between their roots. The roots of all that is ever there
 * are also within the reach of half floats, and their rounding makes 0.1 % of the light.
 */
fn rooted(light: vec4f) -> vec4f { return sqrt(sqrt(sqrt(max(light, vec4f(0.0))))); }
fn unrooted(root: vec4f) -> vec4f { let square = root * root; let fourth = square * square; return fourth * fourth; }

fn gridRadius(i: u32) -> f32 {
  let x = f32(i) / f32(DENSITY_R - 1u);
  return atmo.bottomRadius + max(1e-3, x * x * (atmo.topRadius - atmo.bottomRadius));
}
fn heightUnit(r: f32) -> f32 {
  return sqrt(clamp((r - atmo.bottomRadius) / (atmo.topRadius - atmo.bottomRadius), 0.0, 1.0));
}

/**
 * Light scattered at least twice toward the eye, per unit scattering coefficient and unit irradiance of the source:
 * at radius r, looking along a direction of zenith cosine mu, with the source at zenith cosine muS and at cosine nu
 * from the view. The hardware interpolates height, source angle and view angle; this function, the azimuth.
 */
fn multipleDensity(r: f32, mu: f32, muS: f32, nu: f32, layer: u32) -> vec4f {
  let across = sqrt(max((1.0 - mu * mu) * (1.0 - muS * muS), 1e-12));
  let x = acos(clamp((nu - mu * muS) / across, -1.0, 1.0)) / PI * f32(DENSITY_PHI - 1u);
  let i = min(floor(x), f32(DENSITY_PHI - 2u));
  let u = texFromUnit(muSUnit(muS), f32(DENSITY_MUS));
  let v = texFromUnit(acos(clamp(mu, -1.0, 1.0)) / PI, f32(DENSITY_THETA));
  // Inside the layer's own slab: the filter never mixes in another layer's bands.
  let w = (f32(layer * DENSITY_R) + 0.5 + heightUnit(r) * f32(DENSITY_R - 1u)) / f32(4u * DENSITY_R);
  let a = textureSampleLevel(densityTex, linearSampler, vec3f((i + u) / f32(DENSITY_PHI), v, w), 0.0);
  let b = textureSampleLevel(densityTex, linearSampler, vec3f((i + 1.0 + u) / f32(DENSITY_PHI), v, w), 0.0);
  return unrooted(mix(a, b, x - i));
}

/** Irradiance of horizontal ground by the sky alone (scattered light), per unit irradiance of the source: at sea level
 *  (row 0), and at the height of the eye (row 1). */
fn skyIrradiance4(muS: f32, layer: u32, row: f32) -> vec4f {
  let u = texFromUnit(muSUnit(muS), f32(DENSITY_MUS));
  return unrooted(textureSampleLevel(groundTex, linearSampler, vec2f(u, 0.25 + 0.5 * row), layer, 0.0));
}
fn groundDiffuse(muS: f32, layer: u32) -> vec4f { return skyIrradiance4(muS, layer, 0.0); }
fn eyeDiffuse(muS: f32) -> S16 {
  return S16(skyIrradiance4(muS, 0u, 1.0), skyIrradiance4(muS, 1u, 1.0), skyIrradiance4(muS, 2u, 1.0), skyIrradiance4(muS, 3u, 1.0));
}

struct Source {
  direction: vec3f,     // ENU, true (geometric) direction
  angularRadius: f32,
  irradiance: S16,      // at the top of the atmosphere, W m^-2 nm^-1
};

/** The distance a ray travels inside the atmosphere and whether it ends on the ground sphere. */
fn atmosphereSegment(origin: vec3f, dir: vec3f) -> vec2f {
  let top = raySphere(origin, dir, atmo.topRadius);
  let ground = raySphere(origin, dir, atmo.bottomRadius);
  // raySphere reports a miss as (1e30, −1e30): only a finite, forward root is a hit.
  if (ground.x > 0.0 && ground.x < 1e29) { return vec2f(ground.x, 1.0); }
  return vec2f(max(top.y, 0.0), 0.0);
}
