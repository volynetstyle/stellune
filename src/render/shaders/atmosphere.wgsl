// The spectral atmosphere: medium, transmittance and multiple-scattering lookups, source beams and ray integration,
// in 16 spectral bands. Light scattered more than once comes from a table of its scattering density over height, the
// source's zenith angle and the view direction (lut.wgsl). Requires common.wgsl and these bindings in group 0:
@group(0) @binding(0) var<uniform> atmo: Atmosphere;
@group(0) @binding(1) var profileTex: texture_2d<f32>;        // PROFILE_SAMPLES × 1, rgba32float
@group(0) @binding(2) var transmittanceTex: texture_2d_array<f32>; // optical depth, 4 layers × rgba16float
@group(0) @binding(3) var densityTex: texture_3d<f32>;            // J of orders ≥ 2 (multipleDensity), rgba16float
@group(0) @binding(4) var linearSampler: sampler;
@group(0) @binding(5) var groundTex: texture_2d_array<f32>;       // the ground's diffuse irradiance, 4 layers

const TRANSMITTANCE_SIZE = vec2f(256.0, 64.0);
// The multiple-scattering grid: azimuth from the source × the source's zenith cosine (x), the view's zenith angle (y),
// band layer × height (z). Height and source angle are also the grid of the light field in lut.wgsl.
const DENSITY_PHI = 16u;
const DENSITY_MUS = 64u;
const DENSITY_THETA = 32u;
const DENSITY_R = 32u;
// Keep twilight values above the half-float underflow range. Unit irradiance limits the peak.
const DENSITY_SCALE = 32768.0;
const MUS_ANGLE = atan(6.0);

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

// ---- transmittance: Bruneton (2017) parameterization of (r, μ) for rays that reach the top ----
fn unitFromTex(u: f32, n: f32) -> f32 { return (u - 0.5 / n) / (1.0 - 1.0 / n); }
fn texFromUnit(x: f32, n: f32) -> f32 { return 0.5 / n + x * (1.0 - 1.0 / n); }

fn transmittanceUv(r: f32, mu: f32) -> vec2f {
  let H = sqrt(atmo.topRadius * atmo.topRadius - atmo.bottomRadius * atmo.bottomRadius);
  let rho = sqrt(max(r * r - atmo.bottomRadius * atmo.bottomRadius, 0.0));
  let disc = r * r * (mu * mu - 1.0) + atmo.topRadius * atmo.topRadius;
  let d = max(0.0, -r * mu + sqrt(max(disc, 0.0)));
  let dMin = atmo.topRadius - r;
  let dMax = rho + H;
  return vec2f(texFromUnit((d - dMin) / max(dMax - dMin, 1e-6), TRANSMITTANCE_SIZE.x), texFromUnit(rho / H, TRANSMITTANCE_SIZE.y));
}
fn transmittanceRMu(uv: vec2f) -> vec2f {
  let H = sqrt(atmo.topRadius * atmo.topRadius - atmo.bottomRadius * atmo.bottomRadius);
  let rho = H * unitFromTex(uv.y, TRANSMITTANCE_SIZE.y);
  let r = sqrt(rho * rho + atmo.bottomRadius * atmo.bottomRadius);
  let dMin = atmo.topRadius - r;
  let dMax = rho + H;
  let d = dMin + unitFromTex(uv.x, TRANSMITTANCE_SIZE.x) * (dMax - dMin);
  let mu = select((H * H - rho * rho - d * d) / (2.0 * r * d), 1.0, d <= 0.0);
  return vec2f(r, clamp(mu, -1.0, 1.0));
}
/** Optical depth from radius r along μ to the top (the ray must not meet the ground). */
fn opticalDepthToTop(r: f32, mu: f32) -> S16 {
  let uv = transmittanceUv(r, mu);
  return S16(
    textureSampleLevel(transmittanceTex, linearSampler, uv, 0, 0.0),
    textureSampleLevel(transmittanceTex, linearSampler, uv, 1, 0.0),
    textureSampleLevel(transmittanceTex, linearSampler, uv, 2, 0.0),
    textureSampleLevel(transmittanceTex, linearSampler, uv, 3, 0.0));
}
fn transmittanceToTop(r: f32, mu: f32) -> S16 { return sExpNeg(opticalDepthToTop(r, mu)); }

/** cos of the zenith angle of the geometric horizon of the ground sphere, seen from radius r. */
fn horizonMu(r: f32) -> f32 {
  return -sqrt(max(0.0, 1.0 - (atmo.bottomRadius / r) * (atmo.bottomRadius / r)));
}

/**
 * Light of a source of angular radius α reaching radius r from the direction with zenith cosine μ: the visible
 * circular segment of the disc above the ground sphere, times the transmittance of the centre ray (or of the
 * tangent ray while the disc is cut by the horizon).
 */
fn discVisibility(r: f32, mu: f32, alpha: f32) -> vec2f {
  let muH = horizonMu(r);
  if (mu <= muH - alpha) { return vec2f(muH, 0.0); }
  if (mu >= muH + alpha) { return vec2f(mu, 1.0); }
  // sin(e − eH) in the vertical plane. At a half-degree diameter the difference
  // from the arc is < 0.000004 of a radius, without subtracting two inverse sines.
  let h = mu * (atmo.bottomRadius / r) - muH * sqrt(max(0.0, 1.0 - mu * mu));
  let x = clamp(h / max(alpha, 1e-7), -1.0, 1.0);
  let visible = (acos(-x) + x * sqrt(max(0.0, 1.0 - x * x))) / PI;
  return vec2f(max(mu, muH + 1e-4), visible);
}

fn sourceBeam(r: f32, mu: f32, alpha: f32) -> S16 {
  let v = discVisibility(r, mu, alpha);
  if (v.y <= 0.0) { return s16(0.0); }
  return sScale(transmittanceToTop(r, v.x), v.y);
}

// A work item in the scattering passes handles one vec4. Keeping all sixteen bands
// live at every step in two nested integrals spills registers on integrated GPUs.
fn bands4(s: S16, layer: u32) -> vec4f {
  return select(select(s.a, s.b, layer == 1u), select(s.c, s.d, layer == 3u), layer >= 2u);
}

fn beam4(r: f32, mu: f32, alpha: f32, layer: u32) -> vec4f {
  let v = discVisibility(r, mu, alpha);
  if (v.y <= 0.0) { return vec4f(0.0); }
  let depth = textureSampleLevel(transmittanceTex, linearSampler, transmittanceUv(r, v.x), layer, 0.0);
  return exp(-depth) * v.y;
}

// ---- multiple scattering ----
/** Texture coordinate of a source's zenith cosine: dense near the horizon, where twilight changes fastest. */
fn muSUnit(muS: f32) -> f32 { return 0.5 + 0.5 * atan(6.0 * muS) / MUS_ANGLE; }
fn gridMuS(i: u32) -> f32 { return tan((f32(i) / f32(DENSITY_MUS - 1u) * 2.0 - 1.0) * MUS_ANGLE) / 6.0; }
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
  return mix(a, b, x - i) / DENSITY_SCALE;
}

/** Irradiance of horizontal ground by the sky alone (scattered light), per unit irradiance of the source. */
fn groundDiffuse(muS: f32, layer: u32) -> vec4f {
  let u = texFromUnit(muSUnit(muS), f32(DENSITY_MUS));
  return textureSampleLevel(groundTex, linearSampler, vec2f(u, 0.5), layer, 0.0) / DENSITY_SCALE;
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
