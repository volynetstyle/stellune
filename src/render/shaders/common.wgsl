// Shared definitions. Spectral quantities live in 16 bands of 25 nm on [380, 780] nm, held as four vec4.
// The local frame is ENU (x east, y north, z up); the planet centre is at (0, 0, -observerRadius).
const PI: f32 = 3.14159265358979;

fn cat02(x: vec3f) -> vec3f {
  return vec3f(dot(vec3f(0.7328, 0.4296, -0.1624), x), dot(vec3f(-0.7036, 1.6975, 0.0061), x), dot(vec3f(0.0030, 0.0136, 0.9834), x));
}

/**
 * The cone-mediated chromatic response to a stimulus, 0…1: how much of its chroma the cones carry, from its own
 * photopic luminance (cd/m²) alone, L / (L + σ). σ, the luminance where half the chroma is kept, depends on the hue:
 * reds and yellows keep chroma to a lower luminance than greens and blues (Shin, Yaguchi & Shioiri 2004). It is
 * interpolated in log between half.x (warm) and half.y (cool) by the hue's alignment with the warm axis, D65 → CIE
 * illuminant A in u′v′. The values of half are calibration (src/render/display.ts), not physics.
 */
fn coneChroma(luminance: f32, xyz: vec3f, half: vec2f) -> f32 {
  let uv = vec2f(4.0 * xyz.x, 9.0 * xyz.y) / max(xyz.x + 15.0 * xyz.y + 3.0 * xyz.z, 1e-30) - vec2f(0.19783, 0.46833);
  let along = dot(uv, vec2f(0.72046, 0.69346)) / max(length(uv), 1e-6);
  let warm = 0.25 * (1.0 + along) * (1.0 + along);
  let sigma = exp(mix(log(half.y), log(half.x), warm));
  let l = max(luminance, 0.0);
  return l / (l + sigma);
}

struct S16 { a: vec4f, b: vec4f, c: vec4f, d: vec4f };
fn s16(x: f32) -> S16 { return S16(vec4f(x), vec4f(x), vec4f(x), vec4f(x)); }
fn sAdd(p: S16, q: S16) -> S16 { return S16(p.a + q.a, p.b + q.b, p.c + q.c, p.d + q.d); }
fn sMul(p: S16, q: S16) -> S16 { return S16(p.a * q.a, p.b * q.b, p.c * q.c, p.d * q.d); }
fn sScale(p: S16, k: f32) -> S16 { return S16(p.a * k, p.b * k, p.c * k, p.d * k); }
fn sExpNeg(p: S16) -> S16 { return S16(exp(-p.a), exp(-p.b), exp(-p.c), exp(-p.d)); }
fn sMax(p: S16, k: f32) -> S16 { return S16(max(p.a, vec4f(k)), max(p.b, vec4f(k)), max(p.c, vec4f(k)), max(p.d, vec4f(k))); }
fn sDot(p: S16, q: S16) -> f32 { return dot(p.a, q.a) + dot(p.b, q.b) + dot(p.c, q.c) + dot(p.d, q.d); }
fn sBand(p: S16, i: u32) -> f32 {
  let v = select(select(p.a, p.b, i >= 4u), select(p.c, p.d, i >= 12u), i >= 8u);
  return v[i & 3u];
}

// Constant for one atmosphere state (src/render/atmosphere.ts). Units: km, km^-1, W m^-2 nm^-1.
struct Atmosphere {
  rayleigh: S16,        // Rayleigh scattering at standard density
  aerosol: S16,         // aerosol extinction relative to 550 nm
  ozone: S16,           // ozone absorption per 1e18 m^-3
  cieX: S16, cieY: S16, cieZ: S16, cieV: S16, // band integrals of x̄ ȳ z̄ V' (nm)
  groundAlbedo: S16,
  lowerAirglow: S16,    // zenith column emission at 90 km, W m^-2 sr^-1 nm^-1
  upperAirglow: S16,    // red oxygen lines at 275 km
  nightDiffuse: S16,    // mean radiance of the night sky above the air (airglow, zodiacal light, starlight)
  reflectanceRed: S16,  // spectral reflectance of a linear-sRGB albedo: r·red + b·blue + g·(1 − red − blue)
  reflectanceBlue: S16, // (src/physics/reflectance.ts)
  dispersion: S16,      // refractivity of the air relative to the reference band
  bottomRadius: f32,    // sea-level radius of the local sphere
  topRadius: f32,
  observerRadius: f32,
  aerosolAlbedo: f32,
  aerosolG: f32,
  profileSamples: f32,
  sunlightDip: f32,     // sine of how far under the geometric horizon a source still lights the air
  observerHorizon: f32, // sine of the lowest ray to the eye that comes from space
};

/** Photopic XYZ (cd/m² for radiance in W m^-2 sr^-1 nm^-1) and scotopic luminance (scotopic cd/m²). */
fn toXYZV(l: S16, atmo: Atmosphere) -> vec4f {
  return vec4f(683.0 * sDot(l, atmo.cieX), 683.0 * sDot(l, atmo.cieY), 683.0 * sDot(l, atmo.cieZ), 1700.0 * sDot(l, atmo.cieV));
}

fn raySphere(origin: vec3f, dir: vec3f, radius: f32) -> vec2f {
  // origin relative to the sphere centre; returns (near, far) or (1e30, -1e30) on a miss.
  let len = length(origin);
  let b = dot(origin, dir);
  let c = (len - radius) * (len + radius); // |o|² − R² without the cancellation of two large squares
  let d = b * b - c;
  if (d < 0.0) { return vec2f(1e30, -1e30); }
  // Stable roots: q = −b − sign(b)·√d, t = q and c / q.
  let q = -b - select(-1.0, 1.0, b >= 0.0) * sqrt(d);
  let t0 = q;
  let t1 = select(c / q, 0.0, abs(q) < 1e-30);
  return vec2f(min(t0, t1), max(t0, t1));
}

fn phaseRayleigh(c: f32) -> f32 { return 3.0 / (16.0 * PI) * (1.0 + c * c); }
/** Cornette–Shanks: Henyey–Greenstein with the (1 + c²) Rayleigh-limit correction. */
fn phaseAerosol(c: f32, g: f32) -> f32 {
  let g2 = g * g;
  let denom = max(1.0 + g2 - 2.0 * g * c, 1e-6);
  return 3.0 / (8.0 * PI) * (1.0 - g2) * (1.0 + c * c) / ((2.0 + g2) * denom * sqrt(denom));
}

fn planckRelative(lambdaNm: f32, t: f32) -> f32 {
  // B(λ, T) up to a constant; λ in nm.
  let x = 1.4387769e7 / (lambdaNm * t);
  let l5 = pow(lambdaNm / 550.0, -5.0);
  return l5 / (exp(min(x, 80.0)) - 1.0);
}
fn bandCentre(i: u32) -> f32 { return 392.5 + 25.0 * f32(i); }
fn planckS16(t: f32) -> S16 {
  var v: array<f32, 16>;
  for (var i = 0u; i < 16u; i++) { v[i] = planckRelative(bandCentre(i), t); }
  return S16(vec4f(v[0], v[1], v[2], v[3]), vec4f(v[4], v[5], v[6], v[7]), vec4f(v[8], v[9], v[10], v[11]), vec4f(v[12], v[13], v[14], v[15]));
}
fn log10f(x: f32) -> f32 { return log2(x) * 0.30102999566; }

/**
 * The unit of the points target (src/render/points.ts): radiance × exposure × this, which keeps the brightest
 * radiance the frame can draw (the CPU's bound) at POINTS_PEAK or below in half-float. Writers multiply, readers divide.
 */
const POINTS_PEAK: f32 = 32768.0;
fn pointsScale(exposure: f32, radiance: f32) -> f32 { return min(1.0, POINTS_PEAK / max(exposure * radiance, 1e-30)); }

/** Refraction table on the same signed square-root grid as refraction.ts. Channel 0 takes apparent
 *  elevation, channel 1 takes true elevation. Both give the positive bending angle. */
fn bending(table: texture_2d<f32>, elevation: f32, channel: u32) -> f32 {
  let bottom = -6.0 * PI / 180.0;
  let top = 0.5 * PI;
  let e = clamp(elevation, bottom, top);
  let u = (sqrt(-bottom) + sign(e) * sqrt(abs(e))) / (sqrt(-bottom) + sqrt(top));
  let n = textureDimensions(table).x;
  let x = u * f32(n - 1u);
  let i = min(u32(x), n - 2u);
  return mix(textureLoad(table, vec2u(i, 0u), 0)[channel], textureLoad(table, vec2u(i + 1u, 0u), 0)[channel], x - f32(i));
}
/**
 * (1 − e^{−x}) / x, stable for small x: the share of a segment of optical depth x that reaches its end. In thin air
 * (x ~ 1e-7 at 90 km) 1 − e^{−x} cancels in f32 and the result would depend on each GPU's exp.
 */
fn expIntegral4(x: vec4f, trans: vec4f) -> vec4f {
  let series = 1.0 - x * (0.5 - x * (1.0 / 6.0 - x / 24.0));
  return select(series, (1.0 - trans) / max(x, vec4f(1e-30)), x > vec4f(0.02));
}

// ---------------------------------------------------------------- directions at arcsecond precision
// WGSL's asin/acos/atan2 are only specified to thousands of ULP, several arcseconds at ordinary angles: enough to move
// the Moon's limb by pixels in a narrow view. Directions are therefore built and compared with vector arithmetic.

/** The ray through image point p (in ρ units) of the projection family ρ = k·tan(θ/k); k = 1 is exact (no trig). */
fn projectionRay(p: vec2f, k: f32, forward: vec3f, right: vec3f, up: vec3f) -> vec3f {
  if (k <= 1.0) { return normalize(forward + p.x * right + p.y * up); }
  let rho = length(p);
  if (rho < 1e-9) { return forward; }
  let theta = k * atan(rho / k);
  return normalize(cos(theta) * forward + sin(theta) * (p.x / rho * right + p.y / rho * up));
}

/** dir turned toward the zenith by a small angle within its vertical plane (refraction); 0 leaves it untouched. */
fn tiltUp(dir: vec3f, angle: f32) -> vec3f {
  if (angle == 0.0) { return dir; }
  let cosE = length(dir.xy);
  let h = select(dir.xy / cosE, vec2f(0.0, 1.0), cosE < 1e-12);
  let up = vec3f(-dir.z * h, cosE);
  return normalize(dir * cos(angle) + up * sin(angle));
}

/** Angle between unit vectors: the asin series of |a × b| below 0.05 rad (exact in f32), atan2 beyond. */
fn angularOffset(dir: vec3f, centre: vec3f) -> f32 {
  let s = length(cross(dir, centre));
  let c = dot(dir, centre);
  if (c > 0.0 && s < 0.05) {
    let s2 = s * s;
    return s * (1.0 + s2 * (1.0 / 6.0 + s2 * 0.075));
  }
  return atan2(s, c);
}

/** One triangle over the whole target (the scene and display passes). */
@vertex
fn fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}
