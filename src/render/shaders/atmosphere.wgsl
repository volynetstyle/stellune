// The spectral atmosphere: medium, transmittance and multiple-scattering lookups, source beams and ray integration.
// Precomputation follows Hillaire (2020, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique"),
// in 16 spectral bands instead of RGB. Requires common.wgsl and these bindings in group 0:
@group(0) @binding(0) var<uniform> atmo: Atmosphere;
@group(0) @binding(1) var profileTex: texture_2d<f32>;        // PROFILE_SAMPLES × 1, rgba32float
@group(0) @binding(2) var transmittanceTex: texture_2d_array<f32>; // optical depth, 4 layers × rgba16float
@group(0) @binding(3) var multipleTex: texture_2d_array<f32>;      // ψ_ms, 4 layers × rgba16float
@group(0) @binding(4) var linearSampler: sampler;

const TRANSMITTANCE_SIZE = vec2f(256.0, 64.0);
const MULTIPLE_SIZE = vec2f(32.0, 32.0);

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
fn sourceBeam(r: f32, mu: f32, alpha: f32) -> S16 {
  let muH = horizonMu(r);
  let a = max(alpha, 1e-5);
  let elevationAboveHorizon = asin(clamp(mu, -1.0, 1.0)) - asin(muH);
  if (elevationAboveHorizon <= -a) { return s16(0.0); }
  if (elevationAboveHorizon >= a) { return transmittanceToTop(r, mu); }
  let x = clamp(elevationAboveHorizon / a, -1.0, 1.0);
  let visible = (acos(-x) + x * sqrt(max(0.0, 1.0 - x * x))) / PI;
  return sScale(transmittanceToTop(r, max(mu, muH + 1e-4)), visible);
}

// ---- multiple scattering ψ_ms(r, μ_s), Hillaire's isotropic infinite-order closure ----
fn multipleScattering(r: f32, muS: f32) -> S16 {
  let uv = vec2f(texFromUnit(muS * 0.5 + 0.5, MULTIPLE_SIZE.x),
                 texFromUnit(clamp((r - atmo.bottomRadius) / (atmo.topRadius - atmo.bottomRadius), 0.0, 1.0), MULTIPLE_SIZE.y));
  return S16(
    textureSampleLevel(multipleTex, linearSampler, uv, 0, 0.0),
    textureSampleLevel(multipleTex, linearSampler, uv, 1, 0.0),
    textureSampleLevel(multipleTex, linearSampler, uv, 2, 0.0),
    textureSampleLevel(multipleTex, linearSampler, uv, 3, 0.0));
}

// ---- sources and ray integration ----
struct Source {
  direction: vec3f,     // ENU, true (geometric) direction
  angularRadius: f32,
  irradiance: S16,      // at the top of the atmosphere, W m^-2 nm^-1
};

struct Integral { radiance: S16, transmittance: S16 };

/** Airglow volume emission profile (km^-1), normalized to unit column: the OI/Na/OH layers at 85–100 km. */
fn airglowProfile(h: f32) -> f32 {
  let z = (h - 94.0) / 6.0;
  return exp(-0.5 * z * z) / (6.0 * 2.5066283);
}

fn sourceInScatter(pos: vec3f, r: f32, viewDir: vec3f, src: Source, rayleighS: S16, aerosolS: S16) -> S16 {
  if (src.irradiance.b.z <= 0.0) { return s16(0.0); } // a source switched off (uniform across the dispatch)
  let up = pos / r;
  let muS = dot(up, src.direction);
  let c = dot(viewDir, src.direction);
  let beam = sourceBeam(r, muS, src.angularRadius);
  let single = sAdd(sScale(rayleighS, phaseRayleigh(c)), sScale(aerosolS, phaseAerosol(c, atmo.aerosolG)));
  let multiple = sMul(sAdd(rayleighS, aerosolS), multipleScattering(r, muS));
  return sMul(src.irradiance, sAdd(sMul(single, beam), multiple));
}

/**
 * Radiance scattered toward the origin along `dir` over [0, tMax] (km), from two sources, airglow and, when the ray
 * ends on the ground sphere, the lit ground. `origin` is relative to the planet centre.
 */
fn integrateRay(origin: vec3f, dir: vec3f, tMaxIn: f32, steps: u32, sun: Source, moon: Source, hitsGround: bool) -> Integral {
  var radiance = s16(0.0);
  var transmittance = s16(1.0); // carried multiplicatively: one exp per band per step
  var tPrev = 0.0;
  let tMax = max(tMaxIn, 0.0);
  for (var i = 0u; i < steps; i++) {
    // Quadratic step distribution: fine near the observer where the air is densest.
    let s = (f32(i) + 1.0) / f32(steps);
    let t = tMax * s * s;
    let dt = t - tPrev;
    let tMid = tPrev + 0.5 * dt;
    tPrev = t;
    let pos = origin + dir * tMid;
    let r = length(pos);
    let m = medium(r);
    let sigmaT = extinction(m);
    let rayleighS = sScale(atmo.rayleigh, m.rayleigh);
    let aerosolS = sScale(atmo.aerosol, m.aerosol * atmo.aerosolAlbedo);
    let source = sAdd(sourceInScatter(pos, r, dir, sun, rayleighS, aerosolS), sourceInScatter(pos, r, dir, moon, rayleighS, aerosolS));
    // Airglow emission, and the diffuse night light scattered by the air: isotropic incidence from the upper
    // hemisphere gives a source σ_s·L/2 (phase-averaged).
    let emission = sAdd(sScale(atmo.airglow, airglowProfile(r - atmo.bottomRadius)),
                        sScale(sMul(sAdd(rayleighS, aerosolS), atmo.nightDiffuse), 0.5));
    // Energy-conserving segment integral: ∫ S e^{-τ} = S (1 − e^{−σ dt}) / σ, times the transmittance so far.
    let x = sScale(sigmaT, dt);
    let segT = sExpNeg(x);
    let integ = sScale(sExpIntegral(x), dt);
    radiance = sAdd(radiance, sMul(transmittance, sMul(sAdd(source, emission), integ)));
    transmittance = sMul(transmittance, segT);
  }
  if (hitsGround) {
    let pos = origin + dir * tMax;
    let r = length(pos);
    let up = pos / r;
    var irradiance = s16(0.0);
    for (var k = 0u; k < 2u; k++) {
      var src = sun;
      if (k == 1u) { src = moon; }
      let muS = dot(up, src.direction);
      irradiance = sAdd(irradiance, sScale(sMul(src.irradiance, sourceBeam(r, muS, src.angularRadius)), max(muS, 0.0)));
    }
    radiance = sAdd(radiance, sMul(transmittance, sScale(sMul(irradiance, atmo.groundAlbedo), 1.0 / PI)));
  }
  return Integral(radiance, transmittance);
}

/** The distance a ray travels inside the atmosphere and whether it ends on the ground sphere. */
fn atmosphereSegment(origin: vec3f, dir: vec3f) -> vec2f {
  let top = raySphere(origin, dir, atmo.topRadius);
  let ground = raySphere(origin, dir, atmo.bottomRadius);
  // raySphere reports a miss as (1e30, −1e30): only a finite, forward root is a hit.
  if (ground.x > 0.0 && ground.x < 1e29) { return vec2f(ground.x, 1.0); }
  return vec2f(max(top.y, 0.0), 0.0);
}
