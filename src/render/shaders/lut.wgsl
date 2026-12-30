// Precomputation of the atmosphere lookups (requires common.wgsl, atmosphere.wgsl).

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
/** Whether a program integrates the first order, whose light is the source's own, or one that the order before lights. */
override FIRST: bool = true;
/** The directions and the steps along each that an order is integrated by. The nodes of the zenith cosine below the
 *  horizon (the rays end on the ground) and above it, of the azimuth over [0, π]: the field is even in it. An invocation
 *  follows a ray for so many azimuths beside each other. */
struct Rule { ground: u32, sky: u32, phi: u32, beside: u32, steps: u32 };
/** The first has the sharp things in it: the shadow of the Earth, the narrow glow over the horizon after sunset, the ring
 *  that the aerosol makes around the source. The light that lights the others has none of them. */
fn ruleOf() -> Rule {
  if (FIRST) { return Rule(8u, 16u, 16u, 4u, 48u); }
  return Rule(6u, 10u, 8u, 2u, 24u);
}
const FIELD_MU = 24u;                    // the most nodes of any order
const FIELD_DIRECTIONS = FIELD_MU * 16u; // and directions
// The invocations of a workgroup here. On an Adreno 6xx more than 64 do not all see what the others have shared, though
// there is a barrier between: with 128 and 256 the tables came out wrong, and otherwise each time (2026-12-27).
const TOGETHER = 64u;

// The work of an order, and of the density table after it, is given to the GPU in pieces: so many points of the grid, counted
// through the four band layers, from `first` on.
struct Order { first: u32, last: u32, _pad0: u32, _pad1: u32 };
const GRID_POINTS = DENSITY_MUS * DENSITY_R;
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

/** Gauss–Legendre node (t) and weight on [−1, 1], for the numbers of nodes in ruleOf. */
fn gaussLegendre(i: u32, n: u32) -> vec2f {
  let half = n / 2u;
  let k = select(half - 1u - i, i - half, i >= half);
  var node: vec2f;
  if (FIRST) { // 8 and 16
    var halves = array<vec2f, 12>(
      vec2f(0.1834346424956498, 0.3626837833783620), vec2f(0.5255324099163290, 0.3137066458778873),
      vec2f(0.7966664774136267, 0.2223810344533745), vec2f(0.9602898564975363, 0.1012285362903763),
      vec2f(0.0950125098376374, 0.1894506104550685), vec2f(0.2816035507792589, 0.1826034150449236),
      vec2f(0.4580167776572274, 0.1691565193950025), vec2f(0.6178762444026438, 0.1495959888165767),
      vec2f(0.7554044083550030, 0.1246289712555339), vec2f(0.8656312023878318, 0.0951585116824928),
      vec2f(0.9445750230732326, 0.0622535239386479), vec2f(0.9894009349916499, 0.0271524594117541));
    node = halves[select(0u, 4u, n == 16u) + k];
  } else { // 6 and 10
    var halves = array<vec2f, 8>(
      vec2f(0.2386191860831909, 0.4679139345726910), vec2f(0.6612093864662645, 0.3607615730481386),
      vec2f(0.9324695142031521, 0.1713244923791704),
      vec2f(0.1488743389816312, 0.2955242247147529), vec2f(0.4333953941292472, 0.2692667193099963),
      vec2f(0.6794095682990244, 0.2190863625159820), vec2f(0.8650633666889845, 0.1494513491505806),
      vec2f(0.9739065285171717, 0.0666713443086881));
    node = halves[select(0u, 3u, n == 10u) + k];
  }
  return vec2f(select(-node.x, node.x, i >= half), node.y);
}

/**
 * A zenith cosine and its weight, seen from where the horizon has the cosine muH. The light jumps there from sky to
 * ground, and in twilight all of it is in a narrow band above: the nodes, of Gauss and Legendre in the root of the
 * distance from the horizon, crowd on both sides of it.
 */
fn zenithNode(a: u32, rule: Rule, muH: f32) -> vec2f {
  let ground = a < rule.ground;
  let n = gaussLegendre(select(a - rule.ground, a, ground), select(rule.sky, rule.ground, ground));
  let t = 0.5 + 0.5 * n.x;
  let span = select(1.0 - muH, -(1.0 + muH), ground);
  return vec2f(muH + span * t * t, abs(span) * t * n.y);
}

/** Irradiance of horizontal ground by the previous order at source zenith cosine muS. */
fn previousGround(muS: f32, layer: u32) -> vec4f {
  let x = muSUnit(muS) * f32(DENSITY_MUS - 1u);
  let i = min(u32(x), DENSITY_MUS - 2u);
  let a = fieldIn[fieldIndex(i, layer, SH_K)];
  let b = fieldIn[fieldIndex(i + 1u, layer, SH_K)];
  return unrooted(mix(rooted(a), rooted(b), x - f32(i)));
}

/**
 * Where in a step its light is taken, 0 to 1, from the densities at its ends. The middle of the air in it lies nearer to
 * the denser end than half way, by a twelfth of the logarithm of their ratio. In twilight the light grows with height as
 * fast as the air thins, and its mean is met half way between the two (LEAN in src/physics/sight.ts).
 */
fn lean(before: f32, after: f32) -> f32 {
  return clamp(0.5 + log(max(after, 1e-20) / max(before, 1e-20)) / 24.0, 0.4, 0.6);
}

var<workgroup> fieldRadiance: array<vec4f, FIELD_DIRECTIONS>;
var<workgroup> fieldMu: array<f32, FIELD_MU>;
var<workgroup> fourier: array<vec4f, FIELD_MU * (SH_L + 1u)>;
var<workgroup> legendre: array<f32, FIELD_MU * SH_K>;
var<workgroup> meanRatio: vec4f;

/** What ground of radius r reflects, before its albedo, where the source stands at the zenith cosine mu. */
fn groundLight(r: f32, mu: f32, layer: u32) -> vec4f {
  if (FIRST) { return sunlight4(r, mu, layer) * max(mu, 0.0); }
  return previousGround(mu, layer);
}

/**
 * The radiance of the order from some azimuths at one zenith angle of a grid point, times the weights of these
 * directions, into fieldRadiance. The way through the air is the same at all of them and is followed once: only the light
 * that meets it is not. The azimuths are written out, four in the first order and two in the others: a loop over them
 * would look into an array at each step.
 */
fn integrateRays(part: u32, rule: Rule, r: f32, muS: f32, layer: u32) {
  let a = part / (rule.phi / rule.beside);
  let start = part % (rule.phi / rule.beside) * rule.beside;
  let zenith = zenithNode(a, rule, horizonMu(r));
  let mu = zenith.x;
  let sinTheta = sqrt(max(0.0, 1.0 - mu * mu));
  let dir = vec3f(sinTheta, 0.0, mu);
  let origin = vec3f(0.0, 0.0, r);
  // By azimuth: the cosine of the angle from the source, and the phase functions there.
  let phi = PI * (f32(start) + vec4f(0.5, 1.5, 2.5, 3.5)) / f32(rule.phi);
  let nu = mu * muS + sinTheta * sqrt(max(0.0, 1.0 - muS * muS)) * cos(phi);
  let g = atmo.aerosolG;
  let phaseR = vec4f(phaseRayleigh(nu.x), phaseRayleigh(nu.y), phaseRayleigh(nu.z), phaseRayleigh(nu.w));
  let phaseM = vec4f(phaseAerosol(nu.x, g), phaseAerosol(nu.y, g), phaseAerosol(nu.z, g), phaseAerosol(nu.w, g));
  let kr = bands4(atmo.rayleigh, layer);
  let ka = bands4(atmo.aerosol, layer);
  let ko = bands4(atmo.ozone, layer);

  let seg = atmosphereSegment(origin, dir);
  let ground = seg.y > 0.5;
  // The steps are even in the root of the height over the lowest point of the ray: its beginning if it goes up, its end
  // on the ground, or in between. Along the ray, begin and low count from where its line comes nearest to the centre.
  let begin = r * mu;
  let low = select(max(begin, 0.0), begin + seg.x, ground);
  let lowest = select(select(r * sinTheta, r, mu >= 0.0), atmo.bottomRadius, ground);
  let ends = vec2f(-select(sqrt(max(r - lowest, 0.0)), 0.0, mu >= 0.0),
                   select(sqrt(max(atmo.topRadius - lowest, 0.0)), 0.0, ground));
  var trans = vec4f(1.0);
  var tPrev = 0.0;
  var light = mat4x4f(); // a column for each azimuth
  var before = medium(r);
  for (var i = 1u; i <= rule.steps; i++) {
    let s = mix(ends.x, ends.y, f32(i) / f32(rule.steps));
    let higher = s * s;
    let along = sqrt(higher * (2.0 * lowest + higher) + low * low);
    let t = max(select(along, -along, s < 0.0 || ground) - begin, tPrev);
    let dt = t - tPrev;
    let after = medium(lowest + higher);
    let m = meanMedium(before, after);
    let at = tPrev + dt * lean(before.rayleigh, after.rayleigh);
    let rr = length(origin + dir * at);
    let toSource = (r * muS + at * nu) / rr;
    tPrev = t;
    before = after;
    let rayleigh = kr * m.rayleigh;
    let aerosol = ka * m.aerosol;
    let scattering = aerosol * atmo.aerosolAlbedo;
    let depth = (rayleigh + aerosol + ko * m.ozone) * dt;
    let segT = exp(-depth);
    let seen = trans * (expIntegral4(depth, segT) * dt);
    if (FIRST) {
      let air = seen * rayleigh;
      let haze = seen * scattering;
      let rho = toHorizon(rr);
      let row = rho / toHorizon(atmo.topRadius) * (SUNLIGHT_SIZE.y - 1.0);
      light[0] += (air * phaseR.x + haze * phaseM.x) * sunlightRow(rr, rho, toSource.x, row, layer);
      light[1] += (air * phaseR.y + haze * phaseM.y) * sunlightRow(rr, rho, toSource.y, row, layer);
      light[2] += (air * phaseR.z + haze * phaseM.z) * sunlightRow(rr, rho, toSource.z, row, layer);
      light[3] += (air * phaseR.w + haze * phaseM.w) * sunlightRow(rr, rho, toSource.w, row, layer);
    } else {
      let scattered = seen * (rayleigh + scattering);
      let up = (begin + at) / rr;
      light[0] += scattered * multipleDensity(rr, up, toSource.x, nu.x, layer);
      light[1] += scattered * multipleDensity(rr, up, toSource.y, nu.y, layer);
    }
    trans *= segT;
  }
  if (ground) {
    let rr = length(origin + dir * seg.x);
    let toSource = (r * muS + seg.x * nu) / rr;
    let reflected = trans * bands4(atmo.groundAlbedo, layer) / PI;
    light[0] += reflected * groundLight(rr, toSource.x, layer);
    light[1] += reflected * groundLight(rr, toSource.y, layer);
    if (FIRST) {
      light[2] += reflected * groundLight(rr, toSource.z, layer);
      light[3] += reflected * groundLight(rr, toSource.w, layer);
    }
  }
  let weight = zenith.y * 2.0 * PI / f32(rule.phi); // both halves of the azimuth circle
  let first = a * rule.phi + start;
  fieldRadiance[first] = light[0] * weight;
  fieldRadiance[first + 1u] = light[1] * weight;
  if (FIRST) {
    fieldRadiance[first + 2u] = light[2] * weight;
    fieldRadiance[first + 3u] = light[3] * weight;
  }
  if (start == 0u) { fieldMu[a] = mu; }
}

/**
 * One order of the light field at one grid point and band layer: each invocation integrates its directions, then the
 * radiances are projected onto the harmonics and the horizontal irradiance. The directions are a product grid, so the
 * projection is separable: azimuthal Fourier moments per zenith node, then Legendre sums over the nodes. Order 1 is
 * single scattering of the source beam and its reflection off the ground; order n > 1 reads the density table that
 * order n − 1 built. On the last order, the rest of the series is added as geometric: each further order is taken to
 * keep the shape of this one and to shrink by its mean radiance's ratio to the one before.
 */
@compute @workgroup_size(TOGETHER)
fn scatteringOrder(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) j: u32) {
  let point = (order.first + group.x) % GRID_POINTS;
  let layer = (order.first + group.x) / GRID_POINTS;
  let muS = gridMuS(point % DENSITY_MUS);
  let r = gridRadius(point / DENSITY_MUS);

  let rule = ruleOf();
  let nodes = rule.ground + rule.sky;
  for (var d = j; d < nodes * rule.phi / rule.beside; d += TOGETHER) { integrateRays(d, rule, r, muS, layer); }
  workgroupBarrier();

  // Azimuthal moments Σ_φ L cos mφ of each zenith node, and the Legendre functions at each node.
  for (var t = j; t < nodes * (SH_L + 1u); t += TOGETHER) {
    let node = t / (SH_L + 1u);
    let m = f32(t % (SH_L + 1u));
    var sum = vec4f(0.0);
    for (var b = 0u; b < rule.phi; b++) {
      sum += fieldRadiance[node * rule.phi + b] * cos(m * PI * (f32(b) + 0.5) / f32(rule.phi));
    }
    fourier[t] = sum;
  }
  if (j < nodes) {
    let p = legendreAll(fieldMu[j]);
    for (var k = 0u; k < SH_K; k++) { legendre[j * SH_K + k] = p[k]; }
  }
  workgroupBarrier();

  var c = vec4f(0.0);
  if (j < SH_K) {
    let m = shOrder(j);
    for (var node = 0u; node < nodes; node++) { c += legendre[node * SH_K + j] * fourier[node * (SH_L + 1u) + m]; }
  } else if (j == SH_K) {
    for (var node = 0u; node < nodes; node++) { c += max(fieldMu[node], 0.0) * fourier[node * (SH_L + 1u)]; }
  }
  if (j == 0u) {
    let previous = select(fieldIn[fieldIndex(point, layer, 0u)], c, FIRST);
    meanRatio = clamp(c / max(previous, vec4f(1e-30)), vec4f(0.0), vec4f(0.95));
  }
  workgroupBarrier();
  if (j < FIELD_K) {
    let index = fieldIndex(point, layer, j);
    var sum = c;
    if (!FIRST) { sum += fieldSum[index]; }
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
@compute @workgroup_size(TOGETHER)
fn scatteringDensity(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) j: u32) {
  let point = (order.first + group.x) % GRID_POINTS;
  let layer = (order.first + group.x) / GRID_POINTS;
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
    textureStore(groundOut, vec2u(iMuS, 0u), layer, rooted(fieldIn[base + SH_K]));
    // And at the eye, between the heights of the grid around it.
    let x = heightUnit(atmo.observerRadius) * f32(DENSITY_R - 1u);
    let i = min(u32(x), DENSITY_R - 2u);
    let a = fieldIn[fieldIndex(i * DENSITY_MUS + iMuS, layer, SH_K)];
    let b = fieldIn[fieldIndex((i + 1u) * DENSITY_MUS + iMuS, layer, SH_K)];
    textureStore(groundOut, vec2u(iMuS, 1u), layer, mix(rooted(a), rooted(b), x - f32(i)));
  }
  workgroupBarrier();

  // Σ_l w_l c_lm P̄_l^m(cos θ), by the recurrences of legendreAll.
  for (var t = j; t < DENSITY_THETA * (SH_L + 1u); t += TOGETHER) {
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

  for (var t = j; t < DENSITY_THETA * DENSITY_PHI; t += TOGETHER) {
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
    textureStore(densityOut, vec3u(iPhi * DENSITY_MUS + iMuS, iTheta, layer * DENSITY_R + iR), rooted(density));
  }
}
