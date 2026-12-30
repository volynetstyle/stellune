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
  instrument: f32, discCount: u32,    // the bodies drawn as surfaces: the planets, then STAR_DISCS stars
  starDisc: vec4u,                    // pool slot + 1 of the star each of them stands for, zero for none
  starAt: array<vec4f, STAR_DISCS>,   // its pixel, from the CPU: float32 directions miss by many pixels this deep
  scintillation: f32,                 // what the aperture leaves of it
};
/** Stars close enough to a pixel across to be drawn as surfaces (src/render/starDiscs.ts). */
const STAR_DISCS = 4u;
/** A planet or a steady point. The shape (src/physics/surface.ts) has no camera in it: an image of the unit disc. */
struct Body {
  direction: vec3f, angularRadius: f32,
  irradiance: S16,
  axisU: vec3f, inverseIntegral: f32,
  axisV: vec3f, intrinsicFwhm: f32,
  frameU: vec3f, sunU: f32,
  frameV: vec3f, oblateness: f32,
  frameW: vec3f, sunW: f32,
  limb: vec3f, versine: f32,
  moments: vec3f, twinkle: u32,  // photocentre u, v and variance per axis; a star's scintillation key
  terms: vec4u,    // first term, waves, spots, whether the surface emits
  response: vec4f, // what X, Y, Z and V′ make of a relative change of Y on the surface
  cells: vec3f, cellSeed: u32,  // per radius, rms, phase of the cycle (src/physics/cells.ts)
};
/**
 * A source in the view with everything about it that neither time nor the eye changes: written when the geometry
 * changes (cullStars), read by every frame. flux is above the pixel's background, below the atmosphere, unmodulated.
 */
struct Prepared {
  pixel: vec2f, alpha2: f32, solidAngle: f32,
  flux: vec4f,
  sigma: f32,      // scintillation amplitude
  twinkle: u32,    // its key
  contrast: f32,   // flux.y × contrast = the eye's signal over its threshold; zero for a camera
  extent: f32,     // at least this reach for a wide source, or a planet's radius in pixels
};
/**
 * reach: the profile's radius on the target in pixels, zero for a source not drawn. The planets come first, then as
 * many slots with only their disc's radius in reach, then the points in the order of `prepared`. That order stands
 * while the geometry does: half-float sums depend on it.
 */
struct Instance { centre: vec2f, alpha2: f32, reach: f32, flux: vec4f };
/** A wave (k, amplitude; phase, |k|) or a spot (centre, amplitude; inverse widths east and north, the larger). */
struct SurfaceTerm { geometry: vec4f, scale: vec4f };

@group(1) @binding(0) var<uniform> pf: PointFrame;
@group(1) @binding(1) var<storage, read> stars: array<f32>;            // 9 floats per star: the survey tiles' records (src/astro/survey.ts)
@group(1) @binding(2) var<storage, read> bodies: array<Body>;
@group(1) @binding(3) var<storage, read_write> instances: array<Instance>;
@group(1) @binding(4) var<storage, read_write> drawArgs: array<atomic<u32>, 8>;    // the indirect draw, up to the last point that shows, whether a surface shows, the number of prepared points
@group(1) @binding(5) var skyMapTex: texture_2d<f32>;
@group(1) @binding(6) var refractionTex: texture_2d<f32>;
@group(1) @binding(7) var<uniform> adaptation: array<vec4f, 12>;  // adapt.wgsl, as vec4: [0].x is the exposure
@group(1) @binding(8) var skyMask: texture_2d<f32>;
// The draws have their own group 1 layout (bindings 0, 2, 8, 9, 10): they read the instances read-only, since vertex shaders
// cannot see writable storage and a render pass cannot hold one buffer both writable and read-only.
@group(1) @binding(9) var<storage, read> drawn: array<Instance>;
@group(1) @binding(10) var<storage, read> surfaceTerms: array<SurfaceTerm>;
@group(1) @binding(11) var<storage, read> starGroups: array<u32>;
@group(1) @binding(12) var<storage, read_write> prepared: array<Prepared>;  // the planets first, then the points as they come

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
// above white). Past the largest sprite the profile is tapered to zero at the edge and renormalized. That sprite grows
// with the profile: a fixed one narrowed the seeing of a deep zoom (2.1″ to 1.3″). As src/render/points.ts.
const SPRITE_FLOOR: f32 = 1e-4;
const SPRITE_CAP: f32 = 128.0;
/** The largest sprite, in widths of its profile, where that is more than SPRITE_CAP: 0.07 % of the light is outside. */
const SPRITE_WIDTHS: f32 = 6.0;
fn spriteCap(fwhm: f32) -> f32 { return max(SPRITE_CAP, SPRITE_WIDTHS * fwhm); }
const MOFFAT_ALPHA: f32 = 0.9807295883503098;  // α / FWHM for β = 3: 1 / (2 √(2^⅓ − 1))

/** Moffat β = 3 of unit flux over the plane, pixel units, at squared distance r2 for α² = a2. */
fn moffat(r2: f32, a2: f32) -> f32 {
  let q = 1.0 + r2 / a2;
  return 2.0 / (PI * a2 * q * q * q);
}
/** The radius where a point of `fwhm` pixels whose centre shows `peak` (radiance × exposure) falls to SPRITE_FLOOR. */
fn pointReach(fwhm: f32, peak: f32) -> f32 {
  let r = MOFFAT_ALPHA * fwhm * sqrt(max(pow(peak / SPRITE_FLOOR, 1.0 / 3.0) - 1.0, 0.0));
  return min(max(r, 3.0 * fwhm), spriteCap(fwhm));
}

// What a pixel receives is the profile integrated over its area, so that a source's sum over the pixels is its flux
// wherever it falls on the grid (a sample at the pixel centre swings by ~1 % at FWHM 1.6 px, and a disc a few pixels
// across by 5–30 %). surface.wgsl integrates a disc against this same profile.
/** Inside this distance (pixels) a point's pixels take the exact area integral; outside, the curvature-corrected centre. */
const PIXEL_CORE: f32 = 3.0;

/**
 * The two edges of a pixel at `at` along one axis, with `across` the product of its two coordinates along the other.
 * Along an edge the integral takes atan(b / p) − atan(a / p) with b − a = 1: one arctangent, atan(p / (p² + ab)). The
 * denominator is positive, as ab ≥ −¼ and s ≥ 2.4 (no profile is narrower than 1.6 pixels).
 */
fn moffatEdges(at: vec2f, across: f32, s: f32) -> f32 {
  let p2 = s + at * at;
  let p = sqrt(p2);
  let edges = at / p * (1.0 + s / (2.0 * p2)) * atan(p / (p2 + across));
  return edges.x - edges.y;
}
/** The Moffat (α² = s) integrated over the pixel whose centre is at d from the source. */
fn moffatPixel(d: vec2f, s: f32) -> f32 {
  let r2 = dot(d, d);
  if (r2 >= PIXEL_CORE * PIXEL_CORE) {
    // Far from the core the pixel mean is the centre value plus ∇²/24 (corner differences would lose float32 there).
    return moffat(r2, s) * (1.0 + (3.0 * r2 - s) / (2.0 * (s + r2) * (s + r2)));
  }
  // ∬ of the profile in closed form, −½ ∂/∂s of that for (s + r²)⁻² (the rectangle view-factor integral), between the
  // corners of the pixel.
  let x = d.x + vec2f(0.5, -0.5);
  let y = d.y + vec2f(0.5, -0.5);
  let u = x / (s + x * x);
  let v = y / (s + y * y);
  let near = v * (1.0 + s / (s + x.x * x.x + y * y));
  let far = v * (1.0 + s / (s + x.y * x.y + y * y));
  let corners = 0.5 * s * (u.x * (near.x - near.y) - u.y * (far.x - far.y));
  return (moffatEdges(x, y.x * y.y, s) + moffatEdges(y, x.x * x.y, s) + corners) / (2.0 * PI);
}

/** A body's disc radius in pixels at its projected place. */
fn discRadiusPx(angularRadius: f32, proj: Projected) -> f32 {
  return angularRadius * sqrt(pf.pixelAngle * pf.pixelAngle / proj.solidAngle) / pf.pixelAngle;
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

/**
 * The eye sees no part of a point whose light times `contrast` is under this, whatever it is adapted to: at its
 * brightest twinkling, 1.45 times that, 1 − exp(−ln 2 · x³·⁵) is under half a step of float32 at 1, and so zero.
 */
const UNSEEN: f32 = 0.005;

/**
 * The part of a source that follows the sky, the view and the air, then this frame's modulation of it. Nothing is
 * rejected here for being faint in this frame: the next may be brighter. What this sky hides from the eye stays hidden.
 */
fn emit(trueDir: vec3f, angularRadius: f32, seed: u32) {
  let disc = seed >= pf.starCount && seed < pf.starCount + pf.discCount;
  // #if DEV
  if (pf.probe != 0u && pf.probe != seed + 1u) { return; }
  // #endif
  let dir = apparent(trueDir);
  if (dir.z < pf.horizonApparent) { return; }
  var proj = project(dir);
  if (disc && seed - pf.starCount + STAR_DISCS >= pf.discCount) {
    proj = Projected(pf.starAt[seed - pf.starCount + STAR_DISCS - pf.discCount].xy, pf.pixelAngle * pf.pixelAngle, true);
  }
  if (!proj.ok) { return; }
  let seeingPx = pf.seeing / 206265.0 * pow(1.0 / max(dir.z, 0.02), 0.6) / pf.pixelAngle;
  let discPx = discRadiusPx(angularRadius, proj);
  var intrinsic = 0.0;
  if (seed >= pf.starCount) { intrinsic = bodies[seed - pf.starCount].intrinsicFwhm; }
  let width = vec2f(pf.instrument, intrinsic) / (206265.0 * pf.pixelAngle);
  let fwhm = max(1.6, sqrt(seeingPx * seeingPx + dot(width, width)));
  // Before the flux is known: the largest sprite. The point's own reach is tested once it is.
  let margin = max(spriteCap(fwhm), 4.0 * width.y) + discPx + 1.0;
  if (proj.pixel.x < -margin || proj.pixel.y < -margin || proj.pixel.x > pf.resolution.x + margin || proj.pixel.y > pf.resolution.y + margin) { return; }
  var contrast = 0.0;
  if (pf.mode == 0u) {
    // Visibility for the dark-adapted eye against the local sky (Crumey 2014).
    contrast = pow(10.0, 0.4 * pf.darkSkyLimit) * thresholdLux(2e-4) / (V0_LUX * thresholdLux(skyBackground(dir).y));
  }
  let mu = dir.z;
  let airmassMu = max(mu, 0.02);
  // Only evaluate the spectrum for points that can reach the viewport, and the eye.
  var irradiance: S16;
  // The scintillation's key: the star's own J2000 direction, not its place in the pool (which depends on the order
  // its tile arrived in), so that a star twinkles the same way in every run and when its tile moves; a body's index.
  var twinkle = seed;
  if (disc && bodies[seed - pf.starCount].twinkle != 0u) { twinkle = bodies[seed - pf.starCount].twinkle; }
  if (seed < pf.starCount) {
    let o = seed * 9u;
    let outside = pow(10.0, -0.4 * stars[o + 7u]);
    if (pf.mode == 0u && V0_LUX * outside * contrast < UNSEEN) { return; }
    twinkle = (bitcast<u32>(stars[o]) * 0x9e3779b1u) ^ (bitcast<u32>(stars[o + 1u]) * 0x85ebca6bu) ^ (bitcast<u32>(stars[o + 2u]) * 0xc2b2ae35u);
    let planck = planckS16(stars[o + 8u]);
    irradiance = sScale(planck, V0_IRRADIANCE * outside * CIE_Y_SUM / max(sDot(planck, atmo.cieY), 1e-30));
  } else {
    irradiance = bodies[seed - pf.starCount].irradiance;
  }
  let flux = toXYZV(sMul(irradiance, lightThrough(horizonScale(mu))), atmo);
  if (flux.y <= 0.0) { return; }
  // Scintillation for a naked-eye aperture: grows with air mass (Young 1967), flickers at ~10 Hz.
  var sigma = 0.0;
  if (pf.seeing > 0.0 && intrinsic == 0.0 && angularRadius * 206265.0 < 3.0) { sigma = pf.scintillation * min(0.45, 0.05 * pow(1.0 / airmassMu, 1.75)); }
  let a = MOFFAT_ALPHA * fwhm;
  let source = Prepared(proj.pixel, a * a, proj.solidAngle, flux, sigma, twinkle, contrast, select(4.0 * width.y, discPx, disc));
  if (disc) {
    let i = seed - pf.starCount;
    prepared[i] = source;
    modulateDisc(i, source);
    return;
  }
  // The place in the draw comes last: lanes that reach it with no work left keep nearly the same order every time.
  let instance = modulate(source, 0.0, source.extent);
  let index = atomicAdd(&drawArgs[5], 1u);
  if (pf.discCount + index >= arrayLength(&prepared)) { return; }
  prepared[pf.discCount + index] = source;
  place(index, instance);
}
/** Every point keeps its place. One that does not show is drawn with no size, or not at all past the last that does. */
fn place(index: u32, instance: Instance) {
  instances[2u * pf.discCount + index] = instance;
  if (instance.reach > 0.0) { atomicMax(&drawArgs[1], index + 1u); }
}

/** The source's instance at this frame's scintillation, eye and exposure; reach is zero when nothing of it shows. */
fn modulate(p: Prepared, radius: f32, least: f32) -> Instance {
  let none = Instance(vec2f(0.0), 1.0, 0.0, vec4f(0.0));
  var flux = p.flux;
  if (p.sigma > 0.0) { flux *= max(0.0, 1.0 + p.sigma * smoothNoise(p.twinkle, pf.time * 12.0)); }
  if (p.contrast > 0.0) { flux *= 1.0 - exp(-0.6931 * pow(flux.y * p.contrast, 3.5)); }
  let exposure = adaptation[0].x;
  if (flux.y * exposure / p.solidAngle < 2e-4) { return none; }
  let unit = exposure * pointsScale(exposure, pf.radianceBound);
  let radiance = flux * exposure / p.solidAngle;
  let reach = max(least, pointReach(sqrt(p.alpha2) / MOFFAT_ALPHA, max(max(radiance.x, radiance.y), max(radiance.z, radiance.w)) * moffat(0.0, p.alpha2)));
  let extent = reach + radius;
  if (p.pixel.x < -extent || p.pixel.y < -extent || p.pixel.x > pf.resolution.x + extent || p.pixel.y > pf.resolution.y + extent) { return none; }
  // The taper and its integral are constant across a sprite. Normalize once per source.
  let q = 1.0 + reach * reach / p.alpha2;
  let scale = 1.0 / (1.0 - 1.0 / (q * q) - moffat(reach * reach, p.alpha2) * PI * reach * reach);
  return Instance(p.pixel, p.alpha2, reach, flux * (unit * scale) / p.solidAngle);
}
/** A planet keeps its own instance: its surface is read by the same index. */
fn modulateDisc(i: u32, p: Prepared) {
  let instance = modulate(p, p.extent, 0.0);
  instances[i] = instance;
  if (instance.reach > 0.0) { atomicStore(&drawArgs[4], 1u); }
  instances[pf.discCount + i].reach = p.extent;
}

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
    if (lane < pf.discCount) {
      prepared[lane].solidAngle = 0.0;
      instances[lane].reach = 0.0;
      // A body without a lit part has no image to put its flux in.
      if (bodies[lane].inverseIntegral > 0.0) { emit(bodies[lane].direction, bodies[lane].angularRadius, pf.starCount + lane); }
    }
    for (var i = pf.discCount + lane; i < pf.bodyCount; i += 64u) { emit(bodies[i].direction, 0.0, pf.starCount + i); }
  } else {
    let range = starGroups[group.x - 1u];
    if (lane >= (range >> 24u)) { return; }
    let i = (range & 0xffffffu) + lane;
    if (any(pf.starDisc == vec4u(i + 1u))) { return; }
    let dir = starDirection(i);
    if (dir.z < pf.starLimits.x || dot(dir, pf.forward) < pf.starLimits.y) { return; }
    emit(dir, 0.0, i);
  }
}

/** A frame whose geometry stands: the prepared sources under a new clock, exposure or eye. */
@compute @workgroup_size(64)
fn modulateStars(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i < pf.discCount) {
    if (prepared[i].solidAngle > 0.0) { modulateDisc(i, prepared[i]); }
    return;
  }
  let point = i - pf.discCount;
  if (point < atomicLoad(&drawArgs[5]) && i < arrayLength(&prepared)) {
    place(point, modulate(prepared[i], 0.0, prepared[i].extent));
  }
}

// ---------------------------------------------------------------- drawing
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) profile: vec4f,  // centre, α², reach
  @location(1) @interpolate(flat) flux: vec4f,
  @location(2) @interpolate(flat) edge: f32,
};

fn corner(v: u32, centre: vec2f, half: f32) -> vec4f {
  let corners = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  let pixel = centre + corners[v] * half;
  return vec4f(pixel.x / pf.resolution.x * 2.0 - 1.0, 1.0 - pixel.y / pf.resolution.y * 2.0, 0.0, 1.0);
}

@vertex
fn pointVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) index: u32) -> VOut {
  let inst = drawn[2u * pf.discCount + index];
  var out: VOut;
  out.position = corner(v, inst.centre, inst.reach);
  out.profile = vec4f(inst.centre, inst.alpha2, inst.reach);
  out.flux = inst.flux;
  out.edge = moffat(inst.reach * inst.reach, inst.alpha2);
  return out;
}

@fragment
fn pointFragment(in: VOut) -> @location(0) vec4f {
  let visibility = textureLoad(skyMask, vec2i(in.position.xy), 0).x;
  if (visibility <= 0.0) { discard; }
  // The fragment's own pixel centre relative to the source.
  let d = in.position.xy - in.profile.xy;
  // The pixel integral of the tapered Moffat profile, normalized by modulate().
  let reach = in.profile.w;
  if (dot(d, d) >= reach * reach) { discard; }
  let weight = moffatPixel(d, in.profile.z) - in.edge;
  return in.flux * (weight * visibility);
}
