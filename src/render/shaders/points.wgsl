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
  radianceBound: f32,  // src/render/points.ts: with the exposure, the unit of the points target
  // #if DEV
  probe: u32,          // seed + 1 for the selected point, zero for the whole sky
  // #endif
  instrument: f32, planetCount: u32,
};
struct Body { direction: vec3f, angularRadius: f32, irradiance: S16, toSun: vec3f, intrinsicFwhm: f32 };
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
// above white). Past SPRITE_CAP the profile is tapered to zero at the edge and renormalized. As src/render/points.ts.
const SPRITE_FLOOR: f32 = 1e-4;
const SPRITE_CAP: f32 = 128.0;
const MOFFAT_ALPHA: f32 = 0.9807295883503098;  // α / FWHM for β = 3: 1 / (2 √(2^⅓ − 1))

/** Moffat β = 3 of unit flux over the plane, pixel units, at squared distance r2 for α² = a2. */
fn moffat(r2: f32, a2: f32) -> f32 {
  let q = 1.0 + r2 / a2;
  return 2.0 / (PI * a2 * q * q * q);
}
/** The radius where a point of `fwhm` pixels whose centre shows `peak` (radiance × exposure) falls to SPRITE_FLOOR. */
fn pointReach(fwhm: f32, peak: f32) -> f32 {
  let r = MOFFAT_ALPHA * fwhm * sqrt(max(pow(peak / SPRITE_FLOOR, 1.0 / 3.0) - 1.0, 0.0));
  return min(max(r, 3.0 * fwhm), SPRITE_CAP);
}

// What a pixel receives is the profile integrated over its area, so that a source's sum over the pixels is its flux
// wherever it falls on the grid (a sample at the pixel centre swings by ~1 % at FWHM 1.6 px, and a disc a few pixels
// across by 5–30 %).
/** Inside this distance (pixels) a point's pixels take the exact area integral; outside, the curvature-corrected centre. */
const PIXEL_CORE: f32 = 3.0;
/** Sub-samples per axis of a disc's pixels. Its weights are normalized by their own sum over the disc (cullStars). */
const DISC_SAMPLES: u32 = 3u;

/**
 * ∫₀ˣ∫₀ʸ of the unit-flux Moffat β = 3 (α² = s), signed: −½ ∂/∂s of the closed form for (s + r²)⁻² (the rectangle
 * view-factor integral). H(∞, ∞) = ¼.
 */
fn moffatCorner(x: f32, y: f32, s: f32) -> f32 {
  let p2 = s + x * x;
  let q2 = s + y * y;
  let p = sqrt(p2);
  let q = sqrt(q2);
  let t = x / p * atan(y / p) * (1.0 + s / (2.0 * p2)) + y / q * atan(x / q) * (1.0 + s / (2.0 * q2))
        + s * x * y / (2.0 * (s + x * x + y * y)) * (1.0 / p2 + 1.0 / q2);
  return t / (2.0 * PI);
}
/** The Moffat (α² = s) integrated over the pixel whose centre is at d from the source. */
fn moffatPixel(d: vec2f, s: f32) -> f32 {
  let r2 = dot(d, d);
  if (r2 >= PIXEL_CORE * PIXEL_CORE) {
    // Far from the core the pixel mean is the centre value plus ∇²/24 (corner differences would lose float32 there).
    return moffat(r2, s) * (1.0 + (3.0 * r2 - s) / (2.0 * (s + r2) * (s + r2)));
  }
  let lo = d - 0.5;
  let hi = d + 0.5;
  return moffatCorner(hi.x, hi.y, s) - moffatCorner(lo.x, hi.y, s) - moffatCorner(hi.x, lo.y, s) + moffatCorner(lo.x, lo.y, s);
}

/**
 * A disc's light in the pixel whose centre is at d from its centre (y down), unnormalized: the mean over
 * DISC_SAMPLES² sub-pixels of the coverage (a ramp one sub-pixel wide) times the Lambert sphere lit from sunScreen.
 * A pixel whose sub-pixels are all wholly inside takes the Lambert at its centre: the flux stays exact, since the
 * weights are normalized by their own sum, and a large disc's sum costs a sample a pixel, not nine.
 */
fn discPixel(d: vec2f, r: f32, sunScreen: vec3f) -> f32 {
  let n = f32(DISC_SAMPLES);
  let reach = length(d);
  let inner = 0.5 * sqrt(2.0) * (n - 1.0) / n + 0.5 / n;  // the farthest sub-pixel, and its ramp
  if (reach >= r + inner) { return 0.0; }
  if (reach <= r - inner) {
    let q = vec2f(d.x, -d.y) / r;
    return max(dot(vec3f(q, sqrt(max(0.0, 1.0 - dot(q, q)))), sunScreen), 0.0);
  }
  var sum = 0.0;
  for (var i = 0u; i < DISC_SAMPLES; i++) {
    for (var j = 0u; j < DISC_SAMPLES; j++) {
      let p = d + (vec2f(f32(i), f32(j)) + 0.5) / n - 0.5;
      let q = vec2f(p.x, -p.y) / r;
      let rr = dot(q, q);
      let coverage = clamp((1.0 - sqrt(rr)) * r * n + 0.5, 0.0, 1.0);
      if (coverage <= 0.0) { continue; }
      sum += coverage * max(dot(vec3f(q, sqrt(max(0.0, 1.0 - rr))), sunScreen), 0.0);
    }
  }
  return sum / (n * n);
}

/** A body's disc radius in pixels at its projected place (emit and bodyDisc alike). */
fn discRadiusPx(angularRadius: f32, proj: Projected) -> f32 {
  return angularRadius * sqrt(pf.pixelAngle * pf.pixelAngle / proj.solidAngle) / pf.pixelAngle;
}
/** The direction to the Sun on screen: right, up, toward the viewer. */
fn screenSun(toSun: vec3f) -> vec3f { return vec3f(dot(toSun, pf.right), dot(toSun, pf.up), -dot(toSun, pf.forward)); }

/** A body drawn as a disc this frame, as emit will draw it; r = 0 when it is not one, or nowhere near the view. */
struct DiscView { centre: vec2f, r: f32, sunScreen: vec3f };
fn bodyDisc(b: u32) -> DiscView {
  let none = DiscView(vec2f(0.0), 0.0, vec3f(0.0));
  let body = bodies[b];
  let dir = apparent(body.direction);
  if (dir.z < pf.horizonApparent) { return none; }
  let proj = project(dir);
  if (!proj.ok) { return none; }
  let r = discRadiusPx(body.angularRadius, proj);
  if (r < 0.7 || any(proj.pixel < vec2f(-r - 1.0)) || any(proj.pixel > pf.resolution + r + 1.0)) { return none; }
  return DiscView(proj.pixel, r, screenSun(body.toSun));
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

/** share: for a body drawn as a disc, 1 / the sum of its pixels' weights (cullStars); otherwise unused. */
fn emit(trueDir: vec3f, angularRadius: f32, seed: u32, share: f32) {
  // #if DEV
  if (pf.probe != 0u && pf.probe != seed + 1u) { return; }
  // #endif
  let dir = apparent(trueDir);
  if (dir.z < pf.horizonApparent) { return; }
  let proj = project(dir);
  if (!proj.ok) { return; }
  let seeingPx = pf.seeing / 206265.0 * pow(1.0 / max(dir.z, 0.02), 0.6) / pf.pixelAngle;
  let discPx = discRadiusPx(angularRadius, proj);
  var intrinsic = 0.0;
  if (seed >= pf.starCount) { intrinsic = bodies[seed - pf.starCount].intrinsicFwhm; }
  let width = vec2f(pf.instrument, intrinsic) / (206265.0 * pf.pixelAngle);
  let fwhm = max(1.6, sqrt(seeingPx * seeingPx + dot(width, width)));
  // Before the flux is known: the largest sprite. The point's own reach is tested once it is.
  let margin = max(SPRITE_CAP, 4.0 * width.y) + discPx + 1.0;
  if (proj.pixel.x < -margin || proj.pixel.y < -margin || proj.pixel.x > pf.resolution.x + margin || proj.pixel.y > pf.resolution.y + margin) { return; }
  let mu = dir.z;
  let airmassMu = max(mu, 0.02);
  // Only evaluate the spectrum for points that can reach the viewport.
  var irradiance: S16;
  var toSun = vec3f(0.0);
  var phase = 0.0;
  // The scintillation's key: the star's own J2000 direction, not its place in the pool (which depends on the order
  // its tile arrived in), so that a star twinkles the same way in every run and when its tile moves; a body's index.
  var twinkle = seed;
  if (seed < pf.starCount) {
    let o = seed * 9u;
    twinkle = (bitcast<u32>(stars[o]) * 0x9e3779b1u) ^ (bitcast<u32>(stars[o + 1u]) * 0x85ebca6bu) ^ (bitcast<u32>(stars[o + 2u]) * 0xc2b2ae35u);
    let planck = planckS16(stars[o + 8u]);
    irradiance = sScale(planck, V0_IRRADIANCE * pow(10.0, -0.4 * stars[o + 7u]) * CIE_Y_SUM / max(sDot(planck, atmo.cieY), 1e-30));
  } else {
    let body = bodies[seed - pf.starCount];
    irradiance = body.irradiance;
    toSun = body.toSun;
  }
  var flux = toXYZV(sMul(irradiance, transmittanceToTop(atmo.observerRadius, mu)), atmo);
  if (flux.y <= 0.0) { return; }
  // Scintillation for a naked-eye aperture: grows with air mass (Young 1967), flickers at ~10 Hz.
  let sigma = min(0.45, 0.05 * pow(1.0 / airmassMu, 1.75));
  if (pf.seeing > 0.0 && intrinsic == 0.0 && angularRadius * 206265.0 < 3.0) { flux *= max(0.0, 1.0 + sigma * smoothNoise(twinkle, pf.time * 12.0)); }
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
    let reach = max(4.0 * width.y, pointReach(fwhm, max(max(radiance.x, radiance.y), max(radiance.z, radiance.w)) * moffat(0.0, a * a)));
    if (proj.pixel.x < -reach || proj.pixel.y < -reach || proj.pixel.x > pf.resolution.x + reach || proj.pixel.y > pf.resolution.y + reach) { return; }
    sprite = -reach;
  }
  let sunScreen = screenSun(toSun);
  // A point's profile is normalized in the fragment; a disc's weights by the sum they make.
  if (sprite >= 0.0 && share <= 0.0) { return; }  // a disc nowhere near the view (bodyDisc)
  let scale = select(1.0, share, sprite >= 0.0);
  let index = atomicAdd(&drawArgs[1], 1u);
  if (index >= arrayLength(&instances)) { return; }
  instances[index] = Instance(proj.pixel, fwhm, sprite,
                              flux * (unit * scale) / proj.solidAngle, sunScreen, phase);
}

var<workgroup> partials: array<f32, 64>;
var<workgroup> shares: array<f32, 64>;

// Airless apparent ENU, shared with the catalogue-wide GPU accuracy check.
fn starDirection(i: u32) -> vec3f {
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
  return pf.gcrsToEnu * p;
}

@compute @workgroup_size(64)
fn cullStars(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
  if (group.x == 0u) {
    // The bodies. Each disc's pixels are summed by the whole workgroup first, so that its fragments add up to its flux
    // exactly, at any size, phase and place on the grid (a thin crescent's analytic integral is off by percents).
    for (var b = 0u; b < pf.planetCount; b++) {
      let disc = bodyDisc(b);
      var partial = 0.0;
      if (disc.r > 0.0) {
        let lo = vec2i(floor(disc.centre - disc.r - 1.0));
        let size = vec2i(ceil(disc.centre + disc.r + 1.0)) - lo + 1;
        for (var k = lane; k < u32(size.x * size.y); k += 64u) {
          let p = lo + vec2i(i32(k % u32(size.x)), i32(k / u32(size.x)));
          partial += discPixel(vec2f(p) + 0.5 - disc.centre, disc.r, disc.sunScreen);
        }
      }
      partials[lane] = partial;
      workgroupBarrier();
      if (lane == 0u) {
        var total = 0.0;
        for (var i = 0u; i < 64u; i++) { total += partials[i]; }
        shares[b] = select(0.0, 1.0 / total, total > 0.0);
      }
      workgroupBarrier();
    }
    // Only discs need the workgroup's normalization table. Points can span any number of batches.
    if (lane < pf.planetCount) {
      let body = bodies[lane];
      emit(body.direction, body.angularRadius, pf.starCount + lane, shares[lane]);
    }
    for (var i = pf.planetCount + lane; i < pf.bodyCount; i += 64u) {
      emit(bodies[i].direction, 0.0, pf.starCount + i, 1.0);
    }
  } else {
    let range = starGroups[group.x - 1u];
    if (lane >= (range >> 24u)) { return; }
    let i = (range & 0xffffffu) + lane;
    let dir = starDirection(i);
    if (dir.z < pf.starLimits.x || dot(dir, pf.forward) < pf.starLimits.y) { return; }
    emit(dir, 0.0, i, 1.0);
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
    // (∫ over the disc of radius R: 1 − q⁻² − w(R) π R², q = 1 + R²/α²). Each pixel takes its area integral.
    let reach = -inst.discPx;
    let r2 = dot(d, d);
    if (r2 >= reach * reach) { discard; }
    let alpha = MOFFAT_ALPHA * inst.fwhm;
    let a2 = alpha * alpha;
    let edge = moffat(reach * reach, a2);
    let q = 1.0 + reach * reach / a2;
    weight = (moffatPixel(d, a2) - edge) / (1.0 - 1.0 / (q * q) - edge * PI * reach * reach);
  } else {
    // A resolved disc: Lambert sphere lit from the Sun, over the pixel's area; emit() divided the flux by the sum.
    weight = discPixel(d, inst.discPx, inst.sunScreen);
    if (weight <= 0.0) { discard; }
  }
  return inst.flux * (weight * visibility);
}
