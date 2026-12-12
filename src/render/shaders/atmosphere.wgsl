// The spectral atmosphere: medium, transmittance and multiple-scattering lookups, source beams and ray integration.
// Precomputation follows Hillaire (2020, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique"),
// in 16 spectral bands instead of RGB. Requires common.wgsl and these bindings in group 0:
@group(0) @binding(0) var<uniform> atmo: Atmosphere;
@group(0) @binding(1) var profileTex: texture_2d<f32>;        // PROFILE_SAMPLES × 1, rgba32float
@group(0) @binding(2) var transmittanceTex: texture_2d_array<f32>; // optical depth, 4 layers × rgba16float
@group(0) @binding(3) var multipleTex: texture_2d_array<f32>;      // ψ_ms, 4 layers × rgba16float
@group(0) @binding(4) var linearSampler: sampler;

const TRANSMITTANCE_SIZE = vec2f(256.0, 64.0);
const MULTIPLE_SIZE = vec2f(64.0, 32.0);
// Keep twilight values above the half-float underflow range. Unit irradiance limits the peak.
const MULTIPLE_SCALE = 32768.0;
const MULTIPLE_ANGLE = atan(6.0);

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
