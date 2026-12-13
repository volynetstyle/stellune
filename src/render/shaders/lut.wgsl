// Precomputation of the atmosphere lookups (requires common.wgsl, atmosphere.wgsl).
@group(1) @binding(0) var lutOut: texture_storage_2d_array<rgba16float, write>;

fn store4(p: vec2u, v: S16) {
  textureStore(lutOut, p, 0, v.a);
  textureStore(lutOut, p, 1, v.b);
  textureStore(lutOut, p, 2, v.c);
  textureStore(lutOut, p, 3, v.d);
}

/** Optical depth from (r, μ) to the top, 160 steps dense near the start (the air is densest there). */
@compute @workgroup_size(8, 8)
fn transmittance(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 256u || id.y >= 64u) { return; }
  let rm = transmittanceRMu((vec2f(id.xy) + 0.5) / TRANSMITTANCE_SIZE);
  let origin = vec3f(0.0, 0.0, rm.x);
  let dir = vec3f(sqrt(max(0.0, 1.0 - rm.y * rm.y)), 0.0, rm.y);
  let tMax = max(raySphere(origin, dir, atmo.topRadius).y, 0.0);
  var depth = s16(0.0);
  var tPrev = 0.0;
  let steps = 160u;
  for (var i = 0u; i < steps; i++) {
    let s = (f32(i) + 1.0) / f32(steps);
    let t = tMax * s * s;
    let dt = t - tPrev;
    let pos = origin + dir * (tPrev + 0.5 * dt);
    tPrev = t;
    depth = sAdd(depth, sScale(extinction(medium(length(pos))), dt));
  }
  store4(id.xy, depth);
}

// ---- multiple scattering ----
// The light field L(x, ω) in a spherically symmetric atmosphere under a distant source depends on the height of x, the
// source's zenith cosine there and the direction ω relative to the local vertical and the source's azimuth: the 4D
// field of Bruneton & Neyret (2008). Each order of scattering is kept here, per height and source angle of the
// DENSITY grid, as its real spherical harmonics up to degree SH_L in ω (only cos mφ terms: the field is symmetric
// about the source's vertical plane), plus the irradiance it gives a horizontal surface. Order n + 1 integrates
// along each of FIELD_DIRECTIONS rays the density J of order n (Funk–Hecke: the phase functions act on the harmonics
// through their Legendre moments, so the aerosol's forward lobe and the Rayleigh quadrupole are both kept), and the
// ground reflecting the irradiance of order n. Unlike Hillaire (2020), no order is isotropic and the field at other
// points of a ray is that order's own, not the observer's.
const SH_L = 8u;
const SH_K = (SH_L + 1u) * (SH_L + 2u) / 2u;
const FIELD_K = SH_K + 1u;               // harmonics, then the horizontal irradiance
const FIELD_PHI = 8u;                   // azimuths over [0, π]: the field is even in φ
const FIELD_MU_GROUND = 6u;              // Gauss–Legendre nodes below the horizon (the rays end on the ground)
const FIELD_MU_SKY = 10u;                //                      and above it
const FIELD_DIRECTIONS = (FIELD_MU_GROUND + FIELD_MU_SKY) * FIELD_PHI; // one invocation each
const FIELD_STEPS = 24u;

struct Order { index: u32, last: u32, _pad0: u32, _pad1: u32 };
@group(1) @binding(1) var<uniform> order: Order;
// Field of the previous order (or, for the density pass, the field to scatter), the new order and the running sum:
// FIELD_K vec4f per (grid point, band layer).
@group(1) @binding(2) var<storage, read> fieldIn: array<vec4f>;
@group(1) @binding(3) var<storage, read_write> fieldOut: array<vec4f>;
@group(1) @binding(4) var<storage, read_write> fieldSum: array<vec4f>;
// Legendre moments k_l = 2π ∫ p(c) P_l(c) dc of the aerosol phase function, l = 0…15 (src/render/atmosphere.ts).
@group(1) @binding(5) var<uniform> aerosolMoments: array<vec4f, 4>;
@group(1) @binding(6) var densityOut: texture_storage_3d<rgba16float, write>;
@group(1) @binding(7) var groundOut: texture_storage_2d_array<rgba16float, write>;

fn fieldIndex(point: u32, layer: u32, k: u32) -> u32 { return (point * 4u + layer) * FIELD_K + k; }

/** Harmonic k = l(l + 1)/2 + m of degree l, order m. */
fn shIndex(l: u32, m: u32) -> u32 { return l * (l + 1u) / 2u + m; }
fn shDegree(k: u32) -> u32 {
  var l = 0u;
  while (shIndex(l + 1u, 0u) <= k) { l++; }
  return l;
}
fn shOrder(k: u32) -> u32 { return k - shIndex(shDegree(k), 0u); }

/**
 * The zenith factor of every real orthonormal harmonic even in φ, Y_lm = P̄_l^m(x) cos mφ: the normalized associated
 * Legendre functions (with √2 for m > 0) by the recurrences that keep them of order one at every degree.
 */
fn legendreAll(x: f32) -> array<f32, SH_K> {
  var p: array<f32, SH_K>;
  let s = sqrt(max(0.0, (1.0 - x) * (1.0 + x)));
  var pmm = 0.5 / sqrt(PI);
  for (var m = 0u; m <= SH_L; m++) {
    if (m > 0u) { pmm *= -sqrt(f32(2u * m + 1u) / f32(2u * m)) * s; }
    let scale = select(1.0, sqrt(2.0), m > 0u);
    p[shIndex(m, m)] = pmm * scale;
    if (m == SH_L) { break; }
    var p2 = pmm;
    var p1 = sqrt(f32(2u * m + 3u)) * x * pmm;
    p[shIndex(m + 1u, m)] = p1 * scale;
    for (var l = m + 2u; l <= SH_L; l++) {
      let l2 = f32(l * l);
      let k2 = f32((l - 1u) * (l - 1u));
      let m2 = f32(m * m);
      let next = sqrt((4.0 * l2 - 1.0) / (l2 - m2)) * (x * p1 - sqrt((k2 - m2) / (4.0 * k2 - 1.0)) * p2);
      p[shIndex(l, m)] = next * scale;
      p2 = p1;
      p1 = next;
    }
  }
  return p;
}

fn aerosolMoment(l: u32) -> f32 { return aerosolMoments[l / 4u][l % 4u]; }
fn rayleighMoment(l: u32) -> f32 { return select(select(0.0, 0.1, l == 2u), 1.0, l == 0u); }

/** Gauss–Legendre node (t) and weight on [−1, 1]: 6 nodes for n = 6, else 10. */
fn gaussLegendre(i: u32, n: u32) -> vec2f {
  var t6 = array<vec2f, 3>(vec2f(0.2386191860831909, 0.4679139345726910), vec2f(0.6612093864662645, 0.3607615730481386),
                           vec2f(0.9324695142031521, 0.1713244923791704));
  var t10 = array<vec2f, 5>(vec2f(0.1488743389816312, 0.2955242247147529), vec2f(0.4333953941292472, 0.2692667193099963),
                            vec2f(0.6794095682990244, 0.2190863625159820), vec2f(0.8650633666889845, 0.1494513491505806),
                            vec2f(0.9739065285171717, 0.0666713443086881));
  let half = n / 2u;
  let j = select(half - 1u - i, i - half, i >= half);
  var node: vec2f;
  if (n == 6u) { node = t6[j]; } else { node = t10[j]; }
  return vec2f(select(-node.x, node.x, i >= half), node.y);
}

/** Irradiance of horizontal ground by the previous order at source zenith cosine muS. */
fn previousGround(muS: f32, layer: u32) -> vec4f {
  let x = muSUnit(muS) * f32(DENSITY_MUS - 1u);
  let i = min(u32(x), DENSITY_MUS - 2u);
  let a = fieldIn[fieldIndex(i, layer, SH_K)];
  let b = fieldIn[fieldIndex(i + 1u, layer, SH_K)];
  return mix(a, b, x - f32(i));
}

const FIELD_MU = FIELD_MU_GROUND + FIELD_MU_SKY;
var<workgroup> fieldRadiance: array<vec4f, FIELD_DIRECTIONS>;
var<workgroup> fieldMu: array<f32, FIELD_MU>;
var<workgroup> fourier: array<vec4f, FIELD_MU * (SH_L + 1u)>;
var<workgroup> legendre: array<f32, FIELD_MU * SH_K>;
var<workgroup> meanRatio: vec4f;

/**
 * One order of the light field at one grid point and band layer: each invocation integrates one direction, then the
 * radiances are projected onto the harmonics and the horizontal irradiance. The directions are a product grid, so the
 * projection is separable: azimuthal Fourier moments per zenith node, then Legendre sums over the nodes. Order 1 is
 * single scattering of the source beam and its reflection off the ground; order n > 1 reads the density table that
 * order n − 1 built. On the last order, the rest of the series is added as geometric: each further order is taken to
 * keep the shape of this one and to shrink by its mean radiance's ratio to the one before.
 */
@compute @workgroup_size(FIELD_DIRECTIONS)
fn scatteringOrder(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) j: u32) {
  let point = group.x;
  let layer = group.y;
  let muS = gridMuS(point % DENSITY_MUS);
  let r = gridRadius(point / DENSITY_MUS);
  let origin = vec3f(0.0, 0.0, r);
  let sunDir = vec3f(sqrt(max(0.0, 1.0 - muS * muS)), 0.0, muS);
  let first = order.index == 1u;

  // A direction: the zenith nodes split at the horizon, where the field jumps from sky to ground.
  let a = j / FIELD_PHI;
  let muH = horizonMu(r);
  var mu: f32;
  var weight: f32;
  if (a < FIELD_MU_GROUND) {
    let n = gaussLegendre(a, 6u);
    mu = 0.5 * (muH - 1.0) + 0.5 * (muH + 1.0) * n.x;
    weight = 0.5 * (muH + 1.0) * n.y;
  } else {
    let n = gaussLegendre(a - FIELD_MU_GROUND, 10u);
    mu = 0.5 * (1.0 + muH) + 0.5 * (1.0 - muH) * n.x;
    weight = 0.5 * (1.0 - muH) * n.y;
  }
  let phi = PI * (f32(j % FIELD_PHI) + 0.5) / f32(FIELD_PHI);
  weight *= 2.0 * PI / f32(FIELD_PHI); // both halves of the azimuth circle
  let sinTheta = sqrt(max(0.0, 1.0 - mu * mu));
  let dir = vec3f(sinTheta * cos(phi), sinTheta * sin(phi), mu);
  let nu = dot(dir, sunDir);
  let phaseR = phaseRayleigh(nu);
  let phaseM = phaseAerosol(nu, atmo.aerosolG);
  let kr = bands4(atmo.rayleigh, layer);
  let ka = bands4(atmo.aerosol, layer);
  let ko = bands4(atmo.ozone, layer);

  let seg = atmosphereSegment(origin, dir);
  var trans = vec4f(1.0);
  var tPrev = 0.0;
  var radiance = vec4f(0.0);
  var before = medium(r);
  for (var i = 0u; i < FIELD_STEPS; i++) {
    let s = (f32(i) + 1.0) / f32(FIELD_STEPS);
    let t = seg.x * s * s;
    let dt = t - tPrev;
    let pos = origin + dir * (tPrev + 0.5 * dt);
    tPrev = t;
    let rr = length(pos);
    let up = pos / rr;
    let after = medium(length(origin + dir * t));
    let m = meanMedium(before, after);
    before = after;
    let rayleigh = kr * m.rayleigh;
    let aerosol = ka * m.aerosol;
    let scattering = aerosol * atmo.aerosolAlbedo;
    let depth = (rayleigh + aerosol + ko * m.ozone) * dt;
    let segT = exp(-depth);
    var source: vec4f;
    if (first) {
      source = (rayleigh * phaseR + scattering * phaseM) * beam4(rr, dot(up, sunDir), 0.0, layer);
    } else {
      source = (rayleigh + scattering) * multipleDensity(rr, dot(up, dir), dot(up, sunDir), nu, layer);
    }
    radiance += trans * (expIntegral4(depth, segT) * dt) * source;
    trans *= segT;
  }
  if (seg.y > 0.5) {
    let pos = origin + dir * seg.x;
    let muG = dot(normalize(pos), sunDir);
    var irradiance: vec4f;
    if (first) { irradiance = beam4(length(pos), muG, 0.0, layer) * max(muG, 0.0); }
    else { irradiance = previousGround(muG, layer); }
    radiance += trans * bands4(atmo.groundAlbedo, layer) * irradiance / PI;
  }
  fieldRadiance[j] = radiance * weight;
  if (j % FIELD_PHI == 0u) { fieldMu[a] = mu; }
  workgroupBarrier();

  // Azimuthal moments Σ_φ L cos mφ of each zenith node, and the Legendre functions at each node.
  for (var t = j; t < FIELD_MU * (SH_L + 1u); t += FIELD_DIRECTIONS) {
    let node = t / (SH_L + 1u);
    let m = f32(t % (SH_L + 1u));
    var sum = vec4f(0.0);
    for (var b = 0u; b < FIELD_PHI; b++) {
      sum += fieldRadiance[node * FIELD_PHI + b] * cos(m * PI * (f32(b) + 0.5) / f32(FIELD_PHI));
    }
    fourier[t] = sum;
  }
  if (j < FIELD_MU) {
    let p = legendreAll(fieldMu[j]);
    for (var k = 0u; k < SH_K; k++) { legendre[j * SH_K + k] = p[k]; }
  }
  workgroupBarrier();

  var c = vec4f(0.0);
  if (j < SH_K) {
    let m = shOrder(j);
    for (var node = 0u; node < FIELD_MU; node++) { c += legendre[node * SH_K + j] * fourier[node * (SH_L + 1u) + m]; }
  } else if (j == SH_K) {
    for (var node = 0u; node < FIELD_MU; node++) { c += max(fieldMu[node], 0.0) * fourier[node * (SH_L + 1u)]; }
  }
  if (j == 0u) {
    let previous = select(fieldIn[fieldIndex(point, layer, 0u)], c, first);
    meanRatio = clamp(c / max(previous, vec4f(1e-30)), vec4f(0.0), vec4f(0.95));
  }
  workgroupBarrier();
  if (j < FIELD_K) {
    let index = fieldIndex(point, layer, j);
    var sum = c;
    if (!first) { sum += fieldSum[index]; }
    if (order.last == 1u) { sum += c * meanRatio / (1.0 - meanRatio); }
    fieldOut[index] = c;
    fieldSum[index] = sum;
  }
}

var<workgroup> densityCoefficients: array<vec4f, SH_K>;
var<workgroup> densityZenith: array<vec4f, DENSITY_THETA * (SH_L + 1u)>;

/**
 * The scattering density of a field, J(ω) = Σ (σ_R k_l^R + σ_A ω_A k_l^A) c_lm Y_lm(ω), per unit scattering
 * coefficient, over the view directions of the density table at one grid point and band layer (one workgroup); and
 * the ground's irradiance. Separable like the projection: per view zenith angle and order m the sum over degrees, then
 * per azimuth the cosine series.
 */
@compute @workgroup_size(256)
fn scatteringDensity(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) j: u32) {
  let point = group.x;
  let layer = group.y;
  let iMuS = point % DENSITY_MUS;
  let iR = point / DENSITY_MUS;
  let base = fieldIndex(point, layer, 0u);
  if (j < SH_K) {
    let m = medium(gridRadius(iR));
    let rayleigh = bands4(atmo.rayleigh, layer) * m.rayleigh;
    let scattering = bands4(atmo.aerosol, layer) * m.aerosol * atmo.aerosolAlbedo;
    let l = shDegree(j);
    let w = (rayleigh * rayleighMoment(l) + scattering * aerosolMoment(l)) / max(rayleigh + scattering, vec4f(1e-30));
    densityCoefficients[j] = w * fieldIn[base + j];
  }
  if (j == 0u && iR == 0u) {
    textureStore(groundOut, vec2u(iMuS, 0u), layer, DENSITY_SCALE * max(fieldIn[base + SH_K], vec4f(0.0)));
  }
  workgroupBarrier();

  // Σ_l w_l c_lm P̄_l^m(cos θ), by the recurrences of legendreAll.
  for (var t = j; t < DENSITY_THETA * (SH_L + 1u); t += 256u) {
    let m = t % (SH_L + 1u);
    let x = cos(PI * f32(t / (SH_L + 1u)) / f32(DENSITY_THETA - 1u));
    let s = sqrt(max(0.0, (1.0 - x) * (1.0 + x)));
    var pmm = 0.5 / sqrt(PI);
    for (var i = 1u; i <= m; i++) { pmm *= -sqrt(f32(2u * i + 1u) / f32(2u * i)) * s; }
    var sum = densityCoefficients[shIndex(m, m)] * pmm;
    if (m < SH_L) {
      var p2 = pmm;
      var p1 = sqrt(f32(2u * m + 3u)) * x * pmm;
      sum += densityCoefficients[shIndex(m + 1u, m)] * p1;
      for (var l = m + 2u; l <= SH_L; l++) {
        let l2 = f32(l * l);
        let k2 = f32((l - 1u) * (l - 1u));
        let m2 = f32(m * m);
        let next = sqrt((4.0 * l2 - 1.0) / (l2 - m2)) * (x * p1 - sqrt((k2 - m2) / (4.0 * k2 - 1.0)) * p2);
        sum += densityCoefficients[shIndex(l, m)] * next;
        p2 = p1;
        p1 = next;
      }
    }
    densityZenith[t] = sum * select(1.0, sqrt(2.0), m > 0u);
  }
  workgroupBarrier();

  for (var t = j; t < DENSITY_THETA * DENSITY_PHI; t += 256u) {
    let iPhi = t % DENSITY_PHI;
    let iTheta = t / DENSITY_PHI;
    let c1 = cos(PI * f32(iPhi) / f32(DENSITY_PHI - 1u));
    var cPrev = 1.0;
    var cM = c1;
    var density = densityZenith[iTheta * (SH_L + 1u)];
    for (var m = 1u; m <= SH_L; m++) {
      density += densityZenith[iTheta * (SH_L + 1u) + m] * cM;
      let cNext = 2.0 * c1 * cM - cPrev;
      cPrev = cM;
      cM = cNext;
    }
    // Truncated harmonics can ring below zero far from the lobes.
    textureStore(densityOut, vec3u(iPhi * DENSITY_MUS + iMuS, iTheta, layer * DENSITY_R + iR),
                 DENSITY_SCALE * max(density, vec4f(0.0)));
  }
}
