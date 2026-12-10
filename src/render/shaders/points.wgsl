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
  zoomGain: f32, horizonApparent: f32, refractionOn: f32, _pad: f32,
};
struct Body { direction: vec3f, angularRadius: f32, irradiance: S16, toSun: vec3f, phase: f32 };
struct Instance { centre: vec2f, fwhm: f32, discPx: f32, flux: vec4f, sunScreen: vec3f, phase: f32 };

@group(1) @binding(0) var<uniform> pf: PointFrame;
@group(1) @binding(1) var<storage, read> stars: array<f32>;            // 9 floats per star (tools/build-stars.mts)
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

const V0_IRRADIANCE = 3.631e-11; // W m^-2 nm^-1 of a V = 0 star at 550 nm (Bessell 1998)
const CIE_Y_SUM = 106.8564;
const V0_LUX = 2.54e-6;          // illuminance of a V = 0 star outside the atmosphere

fn refractionCoordinate(e: f32) -> f32 {
  let bottom = -6.0 * PI / 180.0;
  let top = 0.5 * PI;
  let x0 = sqrt(-bottom) / (sqrt(-bottom) + sqrt(top));
  let c = clamp(e, bottom, top);
  return select(x0 + (1.0 - x0) * sqrt(c / top), x0 - x0 * sqrt(c / bottom), c < 0.0);
}
fn refraction(e: f32) -> f32 {
  if (pf.refractionOn < 0.5) { return 0.0; }
  let n = f32(textureDimensions(refractionTex).x);
  let x = refractionCoordinate(e) * (n - 1.0);
  let i = min(u32(x), u32(n) - 2u);
  return mix(textureLoad(refractionTex, vec2u(i, 0u), 0).x, textureLoad(refractionTex, vec2u(i + 1u, 0u), 0).x, x - f32(i));
}
/** Apparent direction of a source at a true direction: solve e_a = e_t + R(e_a). */
fn apparent(trueDir: vec3f) -> vec3f {
  let et = asin(clamp(trueDir.z, -1.0, 1.0));
  var r = 0.0;
  for (var i = 0u; i < 5u; i++) { r = refraction(et + r); }
  return tiltUp(trueDir, r);
}

struct Projected { pixel: vec2f, solidAngle: f32, ok: bool };
/** Inverse of the view projection, with the local pixel solid angle of the projection. */
fn project(dir: vec3f) -> Projected {
  // Rectilinear (k = 1): ρ = tan θ = lateral / c, no trig, exact near the axis where acos(c) loses √ε.
  let c = dot(dir, pf.forward);
  let x = dot(dir, pf.right);
  let y = dot(dir, pf.up);
  let lateral = length(vec2f(x, y));
  let theta = atan2(lateral, c);
  let k = pf.projK;
  if (theta >= k * 0.5 * PI * 0.999) { return Projected(vec2f(0.0), 0.0, false); }
  let rho = select(k * tan(theta / k), lateral / c, k <= 1.0);
  let p = select(vec2f(x, y) / max(lateral, 1e-12) * rho, vec2f(x, y) / c, k <= 1.0) / pf.rhoEdge;
  let pixel = vec2f((p.x / pf.aspect * 0.5 + 0.5) * pf.resolution.x, (0.5 - p.y * 0.5) * pf.resolution.y);
  // dΩ = (dθ/dρ)(sin θ / ρ) dρ² against the centre's (pixelAngle)².
  let radial = 1.0 / (1.0 + (rho / k) * (rho / k));
  let tangential = select(lateral / rho, 1.0, rho < 1e-6);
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

fn emit(trueDir: vec3f, irradiance: S16, angularRadius: f32, toSun: vec3f, phase: f32, seed: u32) {
  let dir = apparent(trueDir);
  if (dir.z < pf.horizonApparent) { return; }
  let proj = project(dir);
  if (!proj.ok) { return; }
  let margin = 64.0 + angularRadius / pf.pixelAngle;
  if (proj.pixel.x < -margin || proj.pixel.y < -margin || proj.pixel.x > pf.resolution.x + margin || proj.pixel.y > pf.resolution.y + margin) { return; }
  let mu = dir.z;
  let airmassMu = max(mu, 0.02);
  var flux = toXYZV(sMul(irradiance, transmittanceToTop(atmo.observerRadius, mu)), atmo);
  if (flux.y <= 0.0) { return; }
  // Scintillation for a naked-eye aperture: grows with air mass (Young 1967), flickers at ~10 Hz.
  let sigma = min(0.45, 0.05 * pow(1.0 / airmassMu, 1.75));
  if (angularRadius * 206265.0 < 3.0) { flux *= max(0.0, 1.0 + sigma * smoothNoise(seed, pf.time * 12.0)); }
  if (pf.mode == 0u) {
    // Visibility for the dark-adapted eye against the local sky (Crumey 2014), with the optical gain of zooming in.
    let background = skyBackground(dir).y;
    let limit = pf.darkSkyLimit - 2.5 * log10f(thresholdLux(background) / thresholdLux(2e-4)) + pf.zoomGain;
    let observed = -2.5 * log10f(flux.y / V0_LUX);
    let ratio = pow(10.0, 0.4 * (limit - observed));
    flux *= 1.0 - exp(-0.6931 * pow(ratio, 3.5));
  }
  let peak = flux.y * adaptation[0] / proj.solidAngle;
  if (peak < 2e-4 && angularRadius / pf.pixelAngle < 0.5) { return; }
  let index = atomicAdd(&drawArgs[1], 1u);
  if (index >= arrayLength(&instances)) { return; }
  let seeingPx = pf.seeing / 206265.0 * pow(1.0 / airmassMu, 0.6) / pf.pixelAngle;
  let sunScreen = vec3f(dot(toSun, pf.right), dot(toSun, pf.up), -dot(toSun, pf.forward));
  instances[index] = Instance(proj.pixel, max(1.6, seeingPx), angularRadius * sqrt(pf.pixelAngle * pf.pixelAngle / proj.solidAngle) / pf.pixelAngle,
                              flux * adaptation[0] / proj.solidAngle, sunScreen, phase);
}

@compute @workgroup_size(64)
fn cullStars(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i < pf.starCount) {
    let o = i * 9u;
    let u = vec3f(stars[o], stars[o + 1u], stars[o + 2u]);
    let motion = vec3f(stars[o + 3u], stars[o + 4u], stars[o + 5u]);
    let parallax = stars[o + 6u];
    let v = stars[o + 7u];
    let temperature = stars[o + 8u];
    var p = normalize(u + motion * pf.years - parallax * pf.observerAu);
    // Relativistic aberration for the observer's barycentric velocity β.
    let b2 = dot(pf.beta, pf.beta);
    let ig = sqrt(1.0 - b2);
    let pb = dot(p, pf.beta);
    p = normalize((ig * p + (1.0 + pb / (1.0 + ig)) * pf.beta) / (1.0 + pb));
    let dir = pf.gcrsToEnu * p;
    let planck = planckS16(temperature);
    let irradiance = sScale(planck, V0_IRRADIANCE * pow(10.0, -0.4 * v) * CIE_Y_SUM / max(sDot(planck, atmo.cieY), 1e-30));
    emit(dir, irradiance, 0.0, vec3f(0.0), 0.0, i);
  } else if (i < pf.starCount + pf.bodyCount) {
    let body = bodies[i - pf.starCount];
    emit(body.direction, body.irradiance, body.angularRadius, body.toSun, body.phase, i);
  }
}

// ---------------------------------------------------------------- drawing
struct VOut { @builtin(position) position: vec4f, @location(0) @interpolate(flat) index: u32, @location(1) offset: vec2f };

@vertex
fn pointVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) index: u32) -> VOut {
  let inst = drawn[index];
  let corners = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  let half = 3.0 * inst.fwhm + inst.discPx + 1.0;
  let offset = corners[v] * half;
  let pixel = inst.centre + offset;
  var out: VOut;
  out.position = vec4f(pixel.x / pf.resolution.x * 2.0 - 1.0, 1.0 - pixel.y / pf.resolution.y * 2.0, 0.0, 1.0);
  out.index = index;
  out.offset = offset;
  return out;
}

@fragment
fn pointFragment(in: VOut) -> @location(0) vec4f {
  if (textureLoad(skyMask, vec2i(in.position.xy), 0).x < 0.5) { discard; }
  let inst = drawn[in.index];
  // The fragment's own pixel centre relative to the source.
  let d = in.position.xy - inst.centre;
  var weight: f32;
  if (inst.discPx < 0.7) {
    // Moffat β = 3, normalized over the plane in pixel units.
    let beta = 3.0;
    let alpha = inst.fwhm / (2.0 * sqrt(pow(2.0, 1.0 / beta) - 1.0));
    weight = (beta - 1.0) / (PI * alpha * alpha) * pow(1.0 + dot(d, d) / (alpha * alpha), -beta);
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
  return inst.flux * weight;
}
