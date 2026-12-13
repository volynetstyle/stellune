// Point sources and small discs: stars from the catalog, planets from the CPU (requires common.wgsl, atmosphere.wgsl).
struct PointFrame {
  right: vec3f, rhoEdge: f32,
  up: vec3f, projK: f32,
  forward: vec3f, aspect: f32,
  resolution: vec2f, pixelAngle: f32, time: f32,
  gcrsToEnu: mat3x3f,
  observerAu: vec3f, years: f32,
  beta: vec3f, starCount: u32,
  bodyCount: u32, mode: u32, seeing: f32, darkSkyLimit: f32,  // mode: 0 eye, 1 camera
  horizonApparent: f32, refractionOn: f32, starLimits: vec2f,
  fromSun: vec3f, deflection: f32,
  radianceBound: f32,  // src/render/pointScale.ts: with the exposure, the unit of the points target
};
struct Body { direction: vec3f, angularRadius: f32, irradiance: S16, toSun: vec3f, phase: f32 };
// discPx: a planet's disc radius in pixels, or for a point (a star, a planet under 0.7 px) minus its reach (pointReach).
struct Instance { centre: vec2f, fwhm: f32, discPx: f32, flux: vec4f, sunScreen: vec3f, phase: f32 };

@group(1) @binding(0) var<uniform> pf: PointFrame;
@group(1) @binding(1) var<storage, read> stars: array<f32>;            // 9 floats per star: the survey tiles' records (src/astro/survey.ts)
@group(1) @binding(2) var<storage, read> bodies: array<Body>;
@group(1) @binding(3) var<storage, read_write> instances: array<Instance>;
@group(1) @binding(4) var<storage, read_write> drawArgs: array<atomic<u32>, 4>;
@group(1) @binding(5) var skyMapTex: texture_2d<f32>;
@group(1) @binding(6) var refractionTex: texture_2d<f32>;
@group(1) @binding(7) var<storage, read> adaptation: array<f32, 16>;
@group(1) @binding(8) var skyMask: texture_2d<f32>;
// The draw has its own group 1 layout (bindings 0, 8, 9): it reads the instances read-only, since vertex shaders
// cannot see writable storage and a render pass cannot hold one buffer both writable and read-only.
@group(1) @binding(9) var<storage, read> drawn: array<Instance>;
@group(1) @binding(11) var<storage, read> starGroups: array<u32>;

const V0_IRRADIANCE = 3.631e-11; // W m^-2 nm^-1 of a V = 0 star at 550 nm (Bessell 1998)
const CIE_Y_SUM = 106.8564;
const V0_LUX = 683.0 * CIE_Y_SUM * V0_IRRADIANCE;

fn apparent(trueDir: vec3f) -> vec3f {
  if (pf.refractionOn < 0.5) { return trueDir; }
  let et = asin(clamp(trueDir.z, -1.0, 1.0));
  return tiltUp(trueDir, bending(refractionTex, et, 1u));
}

struct Projected { pixel: vec2f, solidAngle: f32, ok: bool };
/** Inverse of the view projection, with the local pixel solid angle of the projection. */
fn project(dir: vec3f) -> Projected {
  // Rectilinear (k = 1): ρ = tan θ = lateral / c, no trig, exact near the axis where acos(c) loses √ε.
  let c = dot(dir, pf.forward);
  let x = dot(dir, pf.right);
  let y = dot(dir, pf.up);
  if (pf.projK <= 1.0) {
    if (c <= 0.0) { return Projected(vec2f(0.0), 0.0, false); }
    let pixel = 0.5 * pf.resolution + vec2f(x, -y) / (c * pf.pixelAngle);
    return Projected(pixel, pf.pixelAngle * pf.pixelAngle * c * c * c, true);
  }
  let lateral = length(vec2f(x, y));
  let theta = atan2(lateral, c);
  let k = pf.projK;
  if (theta >= k * 0.5 * PI * 0.999) { return Projected(vec2f(0.0), 0.0, false); }
  let rho = k * tan(theta / k);
  let p = vec2f(x, y) * (rho / max(lateral, 1e-12)) / pf.rhoEdge;
  let pixel = vec2f((p.x / pf.aspect * 0.5 + 0.5) * pf.resolution.x, (0.5 - p.y * 0.5) * pf.resolution.y);
  // dΩ = (dθ/dρ)(sin θ / ρ) dρ² against the centre's (pixelAngle)².
  let radial = 1.0 / (1.0 + (rho / k) * (rho / k));
  let tangential = select(lateral / max(rho, 1e-6), 1.0, rho < 1e-6);
  return Projected(pixel, pf.pixelAngle * pf.pixelAngle * radial * tangential, true);
}

fn skyBackground(dir: vec3f) -> vec4f {
  let size = vec2f(textureDimensions(skyMapTex));
  var az = atan2(dir.x, dir.y);
  if (az < 0.0) { az += 2.0 * PI; }
  let e = asin(clamp(dir.z, -1.0, 1.0));
  let s = sign(e) * sqrt(abs(e) / (0.5 * PI));
  let p = vec2i(vec2f(az / (2.0 * PI), 0.5 * (1.0 - s)) * size);
  return textureLoad(skyMapTex, clamp(p, vec2i(0), vec2i(size) - 1), 0);
}

/** Crumey (2014) eq. 34 point-source threshold illuminance (lux) for a background luminance (cd/m²). */
fn thresholdLux(background: f32) -> f32 {
  let b = max(1e-5, background);
  let root = sqrt(b);
  let quarter = sqrt(root);
  let t = sqrt(max(0.0, 5.949e-8 * root - 2.389e-7 * root * quarter + 2.459e-7 * b)) + 4.12e-4 * quarter - 4.225e-4 * root;
  return t * t;
}

// A point's sprite reaches out to where its profile shows SPRITE_FLOOR, so that its edge is invisible at any zoom: a
// sprite cut at a fixed 3 FWHM showed a zoomed bright star as a square (its profile there is still 10⁻³ of the peak, far
// above white). Past SPRITE_CAP the profile is tapered to zero at the edge and renormalized. As src/render/pointScale.ts.
const SPRITE_FLOOR: f32 = 1e-4;
const SPRITE_CAP: f32 = 128.0;
const MOFFAT_ALPHA: f32 = 0.9805652;  // α / FWHM for β = 3: 1 / (2 √(2^⅓ − 1))

/** Moffat β = 3 of unit flux over the plane, pixel units, at squared distance r2 for α² = a2. */
fn moffat(r2: f32, a2: f32) -> f32 {
  let q = 1.0 + r2 / a2;
  return 2.0 / (PI * a2 * q * q * q);
}
/** The radius where a point of `fwhm` pixels whose centre shows `peak` (radiance × exposure) falls to SPRITE_FLOOR. */
fn pointReach(fwhm: f32, peak: f32) -> f32 {
  let r = MOFFAT_ALPHA * fwhm * sqrt(max(pow(peak / SPRITE_FLOOR, 1.0 / 3.0) - 1.0, 0.0));
  return clamp(r, 3.0 * fwhm, SPRITE_CAP);
}

fn hash(n: u32) -> f32 {
  var x = n * 747796405u + 2891336453u;
  x = ((x >> ((x >> 28u) + 4u)) ^ x) * 277803737u;
  return f32((x >> 22u) ^ x) / 4294967295.0;
}
fn smoothNoise(seed: u32, t: f32) -> f32 {
  let i = floor(t);
  let f = t - i;
  let a = hash(seed ^ u32(i)) * 2.0 - 1.0;
  let b = hash(seed ^ u32(i + 1.0)) * 2.0 - 1.0;
  return mix(a, b, f * f * (3.0 - 2.0 * f));
}

fn emit(trueDir: vec3f, angularRadius: f32, seed: u32) {
  let dir = apparent(trueDir);
  if (dir.z < pf.horizonApparent) { return; }
  let proj = project(dir);
  if (!proj.ok) { return; }
  let seeingPx = pf.seeing / 206265.0 * pow(1.0 / max(dir.z, 0.02), 0.6) / pf.pixelAngle;
  let discPx = angularRadius * sqrt(pf.pixelAngle * pf.pixelAngle / proj.solidAngle) / pf.pixelAngle;
  let fwhm = max(1.6, seeingPx);
  // Before the flux is known: the largest sprite. The point's own reach is tested once it is.
  let margin = SPRITE_CAP + discPx + 1.0;
  if (proj.pixel.x < -margin || proj.pixel.y < -margin || proj.pixel.x > pf.resolution.x + margin || proj.pixel.y > pf.resolution.y + margin) { return; }
  let mu = dir.z;
  let airmassMu = max(mu, 0.02);
  // Only evaluate the spectrum for points that can reach the viewport.
  var irradiance: S16;
  var toSun = vec3f(0.0);
  var phase = 0.0;
  if (seed < pf.starCount) {
    let o = seed * 9u;
    let planck = planckS16(stars[o + 8u]);
    irradiance = sScale(planck, V0_IRRADIANCE * pow(10.0, -0.4 * stars[o + 7u]) * CIE_Y_SUM / max(sDot(planck, atmo.cieY), 1e-30));
  } else {
    let body = bodies[seed - pf.starCount];
    irradiance = body.irradiance;
    toSun = body.toSun;
    phase = body.phase;
  }
  var flux = toXYZV(sMul(irradiance, transmittanceToTop(atmo.observerRadius, mu)), atmo);
  if (flux.y <= 0.0) { return; }
  // Scintillation for a naked-eye aperture: grows with air mass (Young 1967), flickers at ~10 Hz.
  let sigma = min(0.45, 0.05 * pow(1.0 / airmassMu, 1.75));
  if (angularRadius * 206265.0 < 3.0) { flux *= max(0.0, 1.0 + sigma * smoothNoise(seed, pf.time * 12.0)); }
  if (pf.mode == 0u) {
    // Visibility for the dark-adapted eye against the local sky (Crumey 2014).
    let background = skyBackground(dir).y;
    let ratio = flux.y * pow(10.0, 0.4 * pf.darkSkyLimit) * thresholdLux(2e-4) / (V0_LUX * thresholdLux(background));
    flux *= 1.0 - exp(-0.6931 * pow(ratio, 3.5));
  }
  let peak = flux.y * adaptation[0] / proj.solidAngle;
  if (peak < 2e-4 && angularRadius / pf.pixelAngle < 0.5) { return; }
  let unit = adaptation[0] * pointsScale(adaptation[0], pf.radianceBound);
  var sprite = discPx;
  if (discPx < 0.7) {
    let radiance = flux * adaptation[0] / proj.solidAngle;
    let a = MOFFAT_ALPHA * fwhm;
    let reach = pointReach(fwhm, max(max(radiance.x, radiance.y), max(radiance.z, radiance.w)) * moffat(0.0, a * a));
    if (proj.pixel.x < -reach || proj.pixel.y < -reach || proj.pixel.x > pf.resolution.x + reach || proj.pixel.y > pf.resolution.y + reach) { return; }
    sprite = -reach;
  }
  let index = atomicAdd(&drawArgs[1], 1u);
  if (index >= arrayLength(&instances)) { return; }
  let sunScreen = vec3f(dot(toSun, pf.right), dot(toSun, pf.up), -dot(toSun, pf.forward));
  instances[index] = Instance(proj.pixel, fwhm, sprite,
                              flux * unit / proj.solidAngle, sunScreen, phase);
}

@compute @workgroup_size(64)
fn cullStars(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
  if (group.x == 0u) {
    if (lane >= pf.bodyCount) { return; }
    let body = bodies[lane];
    emit(body.direction, body.angularRadius, pf.starCount + lane);
  } else {
    let range = starGroups[group.x - 1u];
    if (lane >= (range >> 24u)) { return; }
    let i = (range & 0xffffffu) + lane;
    let o = i * 9u;
    let u = vec3f(stars[o], stars[o + 1u], stars[o + 2u]);
    let motion = vec3f(stars[o + 3u], stars[o + 4u], stars[o + 5u]);
    let parallax = stars[o + 6u];
    var p = normalize(u + motion * pf.years - parallax * pf.observerAu);
    // Same solar deflection as starDirection(). The squared chord avoids 1 + dot ≈ 0 near the Sun.
    let chord = p + pf.fromSun;
    let bend = pf.deflection / max(1e-6, 0.5 * dot(chord, chord));
    p += (pf.fromSun - dot(p, pf.fromSun) * p) * bend;
    // Relativistic aberration for the observer's barycentric velocity β.
    let b2 = dot(pf.beta, pf.beta);
    let ig = sqrt(1.0 - b2);
    let pb = dot(p, pf.beta);
    p = normalize(ig * p + (1.0 + pb / (1.0 + ig)) * pf.beta);
    let dir = pf.gcrsToEnu * p;
    if (dir.z < pf.starLimits.x || dot(dir, pf.forward) < pf.starLimits.y) { return; }
    emit(dir, 0.0, i);
  }
}

// ---------------------------------------------------------------- drawing
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) centreSize: vec4f,
  @location(1) @interpolate(flat) flux: vec4f,
  @location(2) @interpolate(flat) light: vec4f,
};

@vertex
fn pointVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) index: u32) -> VOut {
  let inst = drawn[index];
  let corners = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  let half = select(inst.discPx + 1.0, -inst.discPx, inst.discPx < 0.0);
  let offset = corners[v] * half;
  let pixel = inst.centre + offset;
  var out: VOut;
  out.position = vec4f(pixel.x / pf.resolution.x * 2.0 - 1.0, 1.0 - pixel.y / pf.resolution.y * 2.0, 0.0, 1.0);
  out.centreSize = vec4f(inst.centre, inst.fwhm, inst.discPx);
  out.flux = inst.flux;
  out.light = vec4f(inst.sunScreen, inst.phase);
  return out;
}

@fragment
fn pointFragment(in: VOut) -> @location(0) vec4f {
  let visibility = textureLoad(skyMask, vec2i(in.position.xy), 0).x;
  if (visibility <= 0.0) { discard; }
  let inst = Instance(in.centreSize.xy, in.centreSize.z, in.centreSize.w, in.flux, in.light.xyz, in.light.w);
  // The fragment's own pixel centre relative to the source.
  let d = in.position.xy - inst.centre;
  var weight: f32;
  if (inst.discPx < 0.0) {
    // Moffat β = 3 within the reach R, less its value at R: round, zero at the edge, and renormalized to unit flux
    // (∫ over the disc of radius R: 1 − q⁻² − w(R) π R², q = 1 + R²/α²).
    let reach = -inst.discPx;
    let r2 = dot(d, d);
    if (r2 >= reach * reach) { discard; }
    let alpha = MOFFAT_ALPHA * inst.fwhm;
    let a2 = alpha * alpha;
    let edge = moffat(reach * reach, a2);
    let q = 1.0 + reach * reach / a2;
    weight = (moffat(r2, a2) - edge) / (1.0 - 1.0 / (q * q) - edge * PI * reach * reach);
  } else {
    // A resolved disc: Lambert sphere lit from the Sun; the disc integral equals the point flux.
    let r = inst.discPx;
    let q = vec2f(d.x, -d.y) / r;
    let rr = dot(q, q);
    let coverage = clamp((1.0 - sqrt(rr)) * r + 0.5, 0.0, 1.0);
    if (coverage <= 0.0) { discard; }
    let n = vec3f(q, sqrt(max(0.0, 1.0 - rr)));
    let g = inst.phase;
    let integral = 2.0 / 3.0 * ((PI - g) * cos(g) + sin(g));
    let lit = max(dot(n, vec3f(inst.sunScreen.xy, inst.sunScreen.z)), 0.0);
    weight = coverage * lit / max(integral * r * r, 1e-6);
  }
  return inst.flux * (weight * visibility);
}
