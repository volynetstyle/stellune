// A resolved body: its illuminated surface seen through the detector's profile (requires points.wgsl). The pixel is
//   ∫ surface(q) · P(pixel − q) dq,   P = the point profile integrated over the pixel,
// with the same P, reach and taper as a point, so that a body is never switched between two models as it grows.
// src/physics/surface.ts maps the visible half of a spheroid to the unit disc (u, v), w = √(1 − u² − v²). u points to
// the light, so each chord along u is lit from the terminator u = −c h to the limb u = h. Both integrals are taken
// in the profile's own marginal coordinates t = x / √(a² + x²), which follow it from far below a pixel to a disc that
// fills the view: at most 10 × 6 evaluations, whatever the radius, phase or field of view.

/**
 * Whether a body may have waves or spots (src/render/points.ts). Without them the pipeline has none of their code, which
 * every pixel of a disc would otherwise pay for.
 */
override SURFACE_DETAIL: bool = true;

/** Squared ratio of the radius to the profile's width at the pixel below which the moments of the light suffice. */
const FAR_RATIO: f32 = 0.0036;
/** Profile radii from the limb and the terminator beyond which the surface is smooth under the profile. */
const SMOOTH_RADII: f32 = 10.0;
/** Radius in profile widths from which all detail is filtered at the pixel, none at the quadrature nodes. */
const LOCAL_RADII: f32 = 4.0;

// Gauss–Legendre nodes through t²(3 − 2t), which makes the square root at the limb analytic. Half of each set: the
// other half mirrors it.
const NODES_V = array<f32, 5>(0.00050621038, 0.0130416932, 0.0688462398, 0.195304788, 0.389169142);
const WEIGHTS_V = array<f32, 5>(0.00257548438, 0.028208797, 0.0884675067, 0.164017447, 0.216730765);
const NODES_U = array<f32, 3>(0.00334328394, 0.0763627911, 0.324432302);
const WEIGHTS_U = array<f32, 3>(0.0167684624, 0.152278041, 0.330953497);

// The profile's transfer function (x²/2) K₂(x), x = frequency × α, as Σ share · exp(−spread x²), within 0.0013.
const SHARES = vec3f(0.33968562, 0.54713093, 0.11318344);
const SPREADS = vec3f(0.0668729, 0.2004648, 0.8932902);

struct Seen { u: vec2f, v: vec2f, s: f32, reach: f32, edge: f32, body: u32 }; // u, v: the disc's axes, pixels, y up

/** What lights the surface: its limb law, or the Sun along u and w with the pole for the spheroid's normal. */
struct Light { limb: vec3f, emits: bool, sun: vec2f, oblateness: f32, pole: vec3f };
/** Radiance at (u, v, w) without detail. */
fn surfaceLight(l: Light, u: f32, v: f32, w: f32) -> f32 {
  if (l.emits) { return l.limb.x + w * (l.limb.y + w * l.limb.z); }
  let pole = dot(l.pole, vec3f(u, v, w));
  return max(0.0, l.sun.x * u + l.sun.y * w) * inverseSqrt(1.0 + l.oblateness * pole * pole);
}

/** Radians per radius up to which the quadrature's nodes follow a term on a small disc. */
const NODE_LIMIT: f32 = 6.0;

/**
 * 1 + Σ terms at (u, v, w). With `local`, each is averaged over the profile by its gradient and curvature there, and
 * grad maps a gradient in (u, v) to one in pixels. Otherwise the caller's quadrature averages them. Terms come in
 * order of frequency, waves and spots apart: only those in (coarsest, finest] are evaluated.
 */
fn surfaceDetail(b: u32, p: vec3f, grad: mat2x2f, spread: vec3f, local: bool, coarsest: f32, finest: f32) -> f32 {
  let terms = bodies[b].terms;
  let x = bodies[b].frameU;
  let y = bodies[b].frameV;
  let z = bodies[b].frameW;
  let m = p.x * x + p.y * y + p.z * z;
  let slope = -p.xy / max(p.z, 1e-3);  // ∂w/∂(u, v)
  let curl = determinant(grad) / max(p.z, 1e-3);
  var sum = 1.0;
  for (var i = terms.x; i < terms.x + terms.y; i++) {
    let scale = surfaceTerms[i].scale;
    if (scale.y > finest) { break; }
    if (scale.y <= coarsest) { continue; }
    let k = surfaceTerms[i].geometry;
    let along = dot(k.xyz, z);
    var kept = 1.0;
    if (local) {
      let g = grad * (vec2f(dot(k.xyz, x), dot(k.xyz, y)) + along * slope);
      // A wave seen face on is stationary at one point, where its curvature still averages it.
      let bent = along * curl;
      kept = dot(SHARES, exp(-0.5 * spread * dot(g, g)) * inverseSqrt(1.0 + spread * spread * bent * bent));
    }
    sum += k.w * kept * cos(dot(k.xyz, m) + scale.x);
  }
  for (var i = terms.x + terms.y; i < terms.x + terms.y + terms.z; i++) {
    let scale = surfaceTerms[i].scale;
    if (scale.z > finest) { break; }
    let c = surfaceTerms[i].geometry;
    if (scale.z <= coarsest || dot(m, c.xyz) <= 0.0) { continue; }
    let east = normalize(vec3f(-c.y, c.x, 0.0));
    let e = east * scale.x;
    let n = cross(c.xyz, east) * scale.y;
    let q = vec2f(dot(m, e), dot(m, n));
    var mean = 0.0;
    if (local) {
      let ge = grad * (vec2f(dot(e, x), dot(e, y)) + dot(e, z) * slope);
      let gn = grad * (vec2f(dot(n, x), dot(n, y)) + dot(n, z) * slope);
      for (var j = 0u; j < 3u; j++) {
        let a = 1.0 + spread[j] * dot(ge, ge);
        let d = 1.0 + spread[j] * dot(gn, gn);
        let o = spread[j] * dot(ge, gn);
        let det = a * d - o * o;
        mean += SHARES[j] * inverseSqrt(det) * exp(-0.5 * (d * q.x * q.x - 2.0 * o * q.x * q.y + a * q.y * q.y) / det);
      }
    } else {
      mean = exp(-0.5 * dot(q, q));
    }
    sum += c.w * mean;
  }
  return sum;
}

// Convective cells, as rawCells in src/physics/cells.ts: a Voronoi pattern in the body's coordinates.
const CELL_MEAN: f32 = 0.4272;
const CELL_RMS: f32 = 0.419;
const FRAGMENT: f32 = 2.7;
const FRAGMENT_SHARE: f32 = 0.45;

fn warped(p: vec3f) -> vec3f { return p + 0.17 * sin(2.3 * p.yzx + vec3f(1.1, 2.7, 4.1)); }
/** The point of a box, from the box's corner, and how bright its cell is. It keeps 0.08 from the box's faces. */
fn cellPoint(box: vec3u, phase: f32) -> vec4f {
  var h = box * 1664525u + 1013904223u;
  h.x += h.y * h.z; h.y += h.z * h.x; h.z += h.x * h.y;
  h ^= h >> vec3u(16u);
  h.x += h.y * h.z; h.y += h.z * h.x; h.z += h.x * h.y;
  let t = fract(vec3f(h) / 4294967296.0 + f32(2u + (h.x >> 4u) % 3u) * phase) - 0.5;
  return vec4f(0.5 + 0.42 * t * (16.0 * abs(t) - 8.0), f32((h.x ^ h.y) * 747796405u) / 4294967296.0);
}
/** The pattern from the squared distances of the two nearest points and the hash of the nearest: zero mean, unit rms. */
fn cellValue(first: vec3f, second: vec3f, bright: vec3f) -> vec3f {
  let near = sqrt(first);
  let t = saturate((sqrt(second) - near) / 0.42);
  return (t * t * (3.0 - 2.0 * t) * (1.0 + 0.45 * (2.0 * bright - 1.0) + 0.6 * (0.5 - near)) - CELL_MEAN) / CELL_RMS;
}

// The points through which the profile is summed, in units of its α with the pixel's own variance: two rings of six,
// each three places and those opposite.
const CELL_RING: f32 = 1.5;
const CELL_INNER: f32 = 0.46 / 1.5;
const CELL_WEIGHTS = vec2f(0.3, 0.7);
const CELL_X = vec3f(0.0, 0.8660254, 0.8660254);
const CELL_Y = vec3f(1.0, 0.5, -0.5);

/** The pattern at centre ± odd + even, for each column, then nearer by CELL_INNER. */
struct Cells12 { a: vec3f, b: vec3f, c: vec3f, d: vec3f };
/**
 * Twelve places at once. The points of the boxes around the centre serve them all, and a place is known by its offset
 * from the centre, to second order: the registers hold it, and no branch splits the loop. That is five times as fast as a search for each place.
 */
fn cellsAround(centre: vec3f, odd: mat3x3f, even: mat3x3f, seed: u32, phase: f32) -> Cells12 {
  let box = floor(centre);
  let f = centre - box;
  let key = bitcast<vec3u>(vec3i(box)) + vec3u(seed, seed >> 11u, seed >> 21u);
  let k = CELL_INNER;
  let o2 = vec3f(dot(odd[0], odd[0]), dot(odd[1], odd[1]), dot(odd[2], odd[2]));
  let e2 = vec3f(dot(even[0], even[0]), dot(even[1], even[1]), dot(even[2], even[2]));
  let cross2 = 2.0 * vec3f(dot(odd[0], even[0]), dot(odd[1], even[1]), dot(odd[2], even[2]));
  let outer = o2 + e2;
  let inner = k * k * (o2 + k * k * e2);
  var first = mat4x3f(vec3f(1e9), vec3f(1e9), vec3f(1e9), vec3f(1e9));
  var second = first;
  var bright = mat4x3f();
  for (var n = 0; n < 27; n++) {
    let o = vec3i(n % 3, (n / 3) % 3, n / 9) - 1;
    let point = cellPoint(key + bitcast<vec3u>(o), phase);
    let e = f - vec3f(o) - point.xyz;
    let r2 = dot(e, e);
    let along = 2.0 * (e * odd);
    let bent = 2.0 * (e * even);
    let far = r2 + outer + bent;
    let near = r2 + inner + k * k * bent;
    let turn = along + cross2;
    let turnNear = k * (along + k * k * cross2);
    let d = mat4x3f(far + turn, far - turn, near + turnNear, near - turnNear);
    bright = mat4x3f(select(bright[0], vec3f(point.w), d[0] < first[0]), select(bright[1], vec3f(point.w), d[1] < first[1]),
                     select(bright[2], vec3f(point.w), d[2] < first[2]), select(bright[3], vec3f(point.w), d[3] < first[3]));
    second = mat4x3f(min(second[0], max(first[0], d[0])), min(second[1], max(first[1], d[1])),
                     min(second[2], max(first[2], d[2])), min(second[3], max(first[3], d[3])));
    first = mat4x3f(min(first[0], d[0]), min(first[1], d[1]), min(first[2], d[2]), min(first[3], d[3]));
  }
  return Cells12(cellValue(first[0], second[0], bright[0]), cellValue(first[1], second[1], bright[1]),
                 cellValue(first[2], second[2], bright[2]), cellValue(first[3], second[3], bright[3]));
}
/** The pattern at one place. The eight boxes that meet at its nearest corner come first and spare most of the others. */
fn cellAt(q: vec3f, seed: u32, phase: f32) -> f32 {
  let box = floor(q);
  let f = q - box;
  let key = bitcast<vec3u>(vec3i(box)) + vec3u(seed, seed >> 11u, seed >> 21u);
  let side = select(vec3i(-1), vec3i(1), f >= vec3f(0.5));
  var best = vec3f(1e9, 1e9, 0.0);     // the two nearest, squared, and the hash of the first
  for (var n = 0; n < 35; n++) {
    var o = side * vec3i(n & 1, (n >> 1u) & 1, n >> 2u);
    if (n >= 8) {
      o = side * (vec3i((n - 8) % 3, ((n - 8) / 3) % 3, (n - 8) / 9) - 1);
      // The nearest a point of that box can be. One beyond the second nearest so far changes nothing.
      let away = max(vec3f(0.0), max(vec3f(o) + 0.08 - f, f - vec3f(o) - 0.92));
      if (all(side * o >= vec3i(0)) || dot(away, away) >= best.y) { continue; }
    }
    let point = cellPoint(key + bitcast<vec3u>(o), phase);
    let e = f - vec3f(o) - point.xyz;
    let r2 = dot(e, e);
    best = vec3f(min(best.x, r2), min(best.y, max(best.x, r2)), select(best.z, point.w, r2 < best.x));
  }
  return cellValue(vec3f(best.x), vec3f(best.y), vec3f(best.z)).x;
}

fn cellSeed(b: u32, octave: u32) -> u32 { return select(bodies[b].cellSeed, bodies[b].cellSeed ^ 0x5bd1e995u, octave == 1u); }
fn cellShare(octave: u32) -> f32 { return select(sqrt(1.0 - FRAGMENT_SHARE * FRAGMENT_SHARE), FRAGMENT_SHARE, octave == 1u); }

// No closed form gives these cells through the profile, so it is summed over twelve points of the disc, each with its
// light. Box sizes are in units of the profile's α. The error against a dense integral, for a field of unit rms: 0.004
// at 25, 0.008 at 12, 0.02 at 7, 0.05 at 4, 0.11 at 2.5, 0.15 at 1.6. Finer cells fade by the gain that fits the
// profile best, and none is evaluated below 0.29. From CELL_SHARP the place itself stands for the profile, within 0.02.
const CELL_FADE: f32 = 0.7;
const CELL_SHARP: f32 = 40.0;
/** Cells per radius up to which the disc's own quadrature follows them while the disc is small. */
const CELL_NODES: f32 = 4.0;

/** A place on the lit disc at or nearest to (u, v). */
fn litPlace(q: vec2f, rim: f32, versine: f32) -> vec3f {
  var p = q * min(1.0, rim / sqrt(max(dot(q, q), 1e-12)));
  let h = sqrt(max(0.0, 1.0 - p.y * p.y));
  p.x = max(p.x, h * (1.0 - versine));
  return vec3f(p, sqrt(max(0.0, 1.0 - dot(p, p))));
}

fn inverse(m: mat2x2f, p: vec2f) -> vec2f { return vec2f(m[1].y * p.x - m[1].x * p.y, m[0].x * p.y - m[0].y * p.x) / determinant(m); }
/** A place of the disc in the cells' coordinates. Beyond the limb it stays on the limb's plane. */
fn cellPlace(body: mat3x3f, q: vec2f) -> vec3f { return body * vec3f(q, sqrt(max(0.0, 1.0 - dot(q, q)))); }
/** The light at three places (u, v), none off the disc. */
fn lightAt(l: Light, u: vec3f, v: vec3f) -> vec3f {
  let w2 = 1.0 - u * u - v * v;
  let w = sqrt(max(w2, vec3f(0.0)));
  return select(vec3f(0.0), vec3f(surfaceLight(l, u.x, v.x, w.x), surfaceLight(l, u.y, v.y, w.y), surfaceLight(l, u.z, v.z, w.z)), w2 > vec3f(0.0));
}

/** 1 + contrast × cells as the profile at a pixel gathers them from around q. toDisc maps pixels to (u, v), `size` is a box in pixels. */
fn surfaceCells(b: u32, source: Light, q: vec2f, toDisc: mat2x2f, s: f32, size: f32, rim: f32, versine: f32) -> f32 {
  let a = sqrt(s + 0.2336);           // with the pixel's own variance
  let centre = litPlace(q, rim, versine);
  // Foreshortened one way only: the cells of the limb go on showing along it. Beyond the limb the profile gathers from
  // as wide a part of the disc as it is far.
  let beyond = inverse(toDisc, q - centre.xy);
  let seen = size / sqrt(a * a + dot(beyond, beyond)) * vec2f(1.0, 1.0 / FRAGMENT);
  let kept = max(vec2f(0.0), 1.0 - 1.06 * exp(-CELL_FADE * max(centre.z, 0.01) * seen * seen));
  if (kept.x <= 0.0) { return 1.0; }
  let x = CELL_RING * a * toDisc[0];
  let y = CELL_RING * a * toDisc[1];
  let du = CELL_X * x.x + CELL_Y * y.x;
  let dv = CELL_X * x.y + CELL_Y * y.y;
  var lightA = CELL_WEIGHTS.x * lightAt(source, q.x + du, q.y + dv);
  var lightB = CELL_WEIGHTS.x * lightAt(source, q.x - du, q.y - dv);
  var lightC = CELL_WEIGHTS.y * lightAt(source, q.x + CELL_INNER * du, q.y + CELL_INNER * dv);
  var lightD = CELL_WEIGHTS.y * lightAt(source, q.x - CELL_INNER * du, q.y - CELL_INNER * dv);
  var gathered = dot(lightA + lightB + lightC + lightD, vec3f(1.0));
  // Beyond the lit disc the profile's wing gathers its nearest part.
  var middle = q;
  if (gathered <= 0.0) {
    middle = centre.xy;
    lightA = vec3f(CELL_WEIGHTS.x);
    lightB = lightA;
    lightC = vec3f(CELL_WEIGHTS.y);
    lightD = lightC;
    gathered = 6.0;
  }
  let body = bodies[b].cells.x * mat3x3f(bodies[b].frameU, bodies[b].frameV, bodies[b].frameW);
  let place = cellPlace(body, middle);
  let d0 = vec2f(du.x, dv.x);
  let d1 = vec2f(du.y, dv.y);
  let d2 = vec2f(du.z, dv.z);
  let ahead = mat3x3f(cellPlace(body, middle + d0), cellPlace(body, middle + d1), cellPlace(body, middle + d2));
  let behind = mat3x3f(cellPlace(body, middle - d0), cellPlace(body, middle - d1), cellPlace(body, middle - d2));
  var field = 0.0;
  for (var octave = 0u; octave < 2u; octave++) {
    if (kept[octave] <= 0.0) { break; }
    let scale = select(1.0, FRAGMENT, octave == 1u);
    if (seen[octave] * centre.z > CELL_SHARP) {
      field += cellShare(octave) * cellAt(warped(scale * (body * centre)), cellSeed(b, octave), bodies[b].cells.z);
      continue;
    }
    let at = warped(scale * place);
    let p = mat3x3f(warped(scale * ahead[0]) - at, warped(scale * ahead[1]) - at, warped(scale * ahead[2]) - at);
    let n = mat3x3f(warped(scale * behind[0]) - at, warped(scale * behind[1]) - at, warped(scale * behind[2]) - at);
    let c = cellsAround(at, 0.5 * (p - n), 0.5 * (p + n), cellSeed(b, octave), bodies[b].cells.z);
    field += kept[octave] * cellShare(octave) * (dot(c.a, lightA) + dot(c.b, lightB) + dot(c.c, lightC) + dot(c.d, lightD)) / gathered;
  }
  return 1.0 + bodies[b].cells.y * field;
}

/** The profile over the pixel against the profile at its centre, to fourth order, less the taper (points.wgsl emit). */
fn pixelFactor(e: vec2f, s: f32, edgeScale: f32) -> f32 {
  let q2 = e * e;
  let r2 = q2.x + q2.y;
  let q = s + r2;
  let i = 1.0 / q;
  let i2 = i * i;
  let second = (3.0 * r2 - s) * 0.5 * i2;
  let fourth = (2304.0 + s * i * (-7680.0 + s * i * 5760.0)) * i2 / 1920.0;
  let cross4 = (48.0 - 480.0 * r2 * i + 5760.0 * q2.x * q2.y * i2) * i2 / 1440.0;
  let t = q * edgeScale;
  return 1.0 + second + fourth + cross4 - t * t * t;
}

/** x / √(a² + x²) from x0 to x1, without cancellation when both lie on one side. */
fn marginalSpan(x0: f32, x1: f32, a2: f32) -> vec2f {
  let i0 = inverseSqrt(a2 + x0 * x0);
  let i1 = inverseSqrt(a2 + x1 * x1);
  let t0 = x0 * i0;
  let t1 = x1 * i1;
  if (x0 * x1 <= 0.0) { return vec2f(t0, t1 - t0); }
  return vec2f(t0, a2 * i0 * i0 * i1 * i1 * (x1 - x0) * (x1 + x0) / (t0 + t1));
}

/** The share of the body's flux in the pixel at d from its centre (pixels, y up): as if it were plain, then with its detail. */
fn surfacePixel(d: vec2f, view: Seen) -> vec2f {
  let b = view.body;
  let s = view.s;
  let shape = bodies[b].moments;
  let radius = length(view.u);
  let toCentre = d - shape.x * view.u - shape.y * view.v;
  let far2 = dot(toCentre, toCentre);
  let reach2 = view.reach * view.reach;
  if (radius * radius < FAR_RATIO * (s + far2)) {
    if (far2 >= reach2) { return vec2f(0.0); }
    let q = s + far2;
    return vec2f(1.0) * (moffatPixel(toCentre, s) + moffat(far2, s) * 6.0 * shape.z * radius * radius * (3.0 * far2 - s) / (q * q) - view.edge);
  }
  let along = view.u / radius;
  let across = vec2f(-along.y, along.x);
  let height = dot(view.v, across);      // the disc's half-width across the chords, signed
  let shear = dot(view.v, along);
  let area = radius * abs(height);
  let unit = bodies[b].inverseIntegral / area;
  let x = dot(d, along);
  let y = dot(d, across);
  // The pixel's own place on the disc.
  let v0 = y / height;
  let u0 = (x - v0 * shear) / radius;
  let rho2 = u0 * u0 + v0 * v0;
  let versine = bodies[b].versine;
  let source = Light(bodies[b].limb, bodies[b].terms.w != 0u, vec2f(bodies[b].sunU, bodies[b].sunW), bodies[b].oblateness,
                     vec3f(bodies[b].frameU.z, bodies[b].frameV.z, bodies[b].frameW.z));
  let detailed = SURFACE_DETAIL && (bodies[b].terms.y + bodies[b].terms.z > 0u || bodies[b].cells.x > 0.0);
  // Columns of the inverse transpose of [u v]: the gradient in pixels of a function of (u, v).
  let turn = height * radius;
  let grad = mat2x2f(vec2f(view.v.y, -view.v.x) / turn, vec2f(-view.u.y, view.u.x) / turn);
  let widths = min(radius, abs(height)) / sqrt(s);
  // Variance per axis of each Gaussian share of the profile, with the pixel's. A wave keeps the most where it is
  // seen face on. Where even that is below 1 % of its amplitude, no finer term is looked at.
  let spread = 2.0 * SPREADS * s + 1.0 / 12.0;
  let finest = 35.0 * area / spread.x;
  let nodes = select(0.0, NODE_LIMIT, widths < LOCAL_RADII);
  let cellNodes = nodes > 0.0 && bodies[b].cells.x > 0.0 && bodies[b].cells.x <= CELL_NODES;
  var detail = 1.0;
  if (detailed) {
    // Off the disc or beyond the terminator the profile gathers the nearest lit part.
    let rim = 1.0 - 0.5 / max(widths, 1.0);
    detail = surfaceDetail(b, litPlace(vec2f(u0, v0), rim, versine), grad, spread, true, nodes, finest);
    let cells = bodies[b].cells;
    if (cells.x > 0.0 && !cellNodes) {
      // (u, v) per pixel right and up: the transpose of grad.
      detail = max(0.0, detail) * surfaceCells(b, source, vec2f(u0, v0), transpose(grad), s, min(radius, abs(height)) / cells.x, rim, versine);
    }
  }
  // Well inside the lit disc the mean is the centre plus the profile's second moment.
  let clear = SMOOTH_RADII / max(widths, 1e-6);
  if (rho2 < 1.0 && 1.0 - sqrt(rho2) > clear) {
    let w = sqrt(1.0 - rho2);
    let terminator = u0 + sqrt(1.0 - v0 * v0) * (versine - 1.0);
    let light = surfaceLight(source, u0, v0, w);
    let lit = source.sun.x * u0 + source.sun.y * w;
    let fall = length(vec2f(source.sun.x - source.sun.y * u0 / w, source.sun.y * v0 / w));
    if (source.emits || (terminator > clear && lit > clear * fall)) {
      // Δw in pixels, with the other factors' slower variation left out.
      let curve = (dot(grad[0], grad[0]) * (1.0 - v0 * v0) + 2.0 * dot(grad[0], grad[1]) * u0 * v0 + dot(grad[1], grad[1]) * (1.0 - u0 * u0)) / (w * w * w);
      let rate = select(source.sun.y, source.limb.y + 2.0 * w * source.limb.z, source.emits);
      let q = 1.0 + reach2 / s;
      let held = 1.0 - 1.0 / (q * q) - view.edge * PI * reach2;  // the integral of the tapered profile (emit)
      return max(0.0, light - rate * curve * (0.25 * s + 1.0 / 24.0)) * held * vec2f(1.0, detail) * unit;
    }
  }
  // Chords within reach of the pixel, as offsets z across and x along.
  let z0 = max(-abs(height) - y, -view.reach);
  let z1 = min(abs(height) - y, view.reach);
  if (z1 <= z0) { return vec2f(0.0); }
  let edgeScale = 1.0 / (s + reach2);
  let outer = marginalSpan(z0, z1, s);
  let atNodes = detailed && nodes > 0.0;
  var total = vec2f(0.0);
  for (var i = 0u; i < 10u; i++) {
    let mirror = i >= 5u;
    let ni = select(NODES_V[i % 5u], 1.0 - NODES_V[9u - i], mirror);
    let t = outer.x + outer.y * ni;
    let keep = (1.0 - t) * (1.0 + t);
    let z = t * sqrt(s / keep);
    let v = (y + z) / height;
    let h2 = (1.0 - v) * (1.0 + v);
    if (h2 <= 0.0) { continue; }
    let h = sqrt(h2);
    let a2 = s + z * z;
    let bound = sqrt(max(0.0, reach2 - z * z));
    let start = v * shear - x;
    let limbAt = start + h * radius;
    let litWidth = h * versine * radius;
    let x1 = min(limbAt, bound);
    let x0 = max(limbAt - litWidth, -bound);
    if (x1 <= x0) { continue; }
    let narrow = (x1 - x0) * (x1 - x0) < 0.25 * a2;
    let inner = marginalSpan(x0, x1, a2);
    var chord = vec2f(0.0);
    for (var j = 0u; j < 6u; j++) {
      let far = j >= 3u;
      let k = select(j, 5u - j, far);
      let nj = select(NODES_U[k], 1.0 - NODES_U[k], far);
      var e: f32;
      var depth: f32;    // distance from the limb, kept exact for a crescent thinner than float32 at this radius
      var weight: f32;
      if (narrow) {
        e = x0 + (x1 - x0) * nj;
        depth = (limbAt - x1) + (x1 - x0) * select(1.0 - NODES_U[k], NODES_U[k], far);
        let m = a2 / (a2 + e * e);
        weight = m * m * m * (x1 - x0) * inverseSqrt(a2);
      } else {
        let q = inner.x + inner.y * nj;
        let c2 = (1.0 - q) * (1.0 + q);
        let c = sqrt(c2);
        e = q * sqrt(a2) / c;
        depth = limbAt - e;
        weight = c2 * c * inner.y;
      }
      depth = clamp(depth / radius, 0.0, h * versine);
      let u = h - depth;
      let w = sqrt(max(0.0, depth * (2.0 * h - depth)));
      var light = vec2f(surfaceLight(source, u, v, w));
      if (atNodes) { light.y *= surfaceDetail(b, vec3f(u, v, w), grad, spread, false, 0.0, nodes); }
      if (cellNodes) {
        let m = u * bodies[b].frameU + v * bodies[b].frameV + w * bodies[b].frameW;
        light.y *= 1.0 + bodies[b].cells.y * cellShare(0u) * cellAt(warped(bodies[b].cells.x * m), bodies[b].cellSeed, bodies[b].cells.z);
      }
      chord += weight * WEIGHTS_U[k] * light * pixelFactor(e * along + z * across, s, edgeScale);
    }
    total += chord * keep * outer.y * WEIGHTS_V[select(i, 9u - i, mirror)];
  }
  // ¾ and 8/(3π): the marginals of the Moffat profile with β = 3.
  return max(vec2f(0.0), total) * (2.0 / PI) * unit * vec2f(1.0, detail);
}

struct SurfaceOut {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) profile: vec4f,
  @location(1) @interpolate(flat) flux: vec4f,
  @location(2) @interpolate(flat) axes: vec4f,
  @location(3) @interpolate(flat) body: u32,
};

/** A tangent vector at the body, turned with it onto the screen: right, up. Its length is kept. */
fn onScreen(tangent: vec3f, direction: vec3f) -> vec2f {
  let back = dot(tangent, pf.forward) / (1.0 + dot(direction, pf.forward));
  return vec2f(dot(tangent, pf.right) - back * dot(direction, pf.right), dot(tangent, pf.up) - back * dot(direction, pf.up));
}

@vertex
fn surfaceVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) index: u32) -> SurfaceOut {
  let inst = drawn[index];
  let r = drawn[pf.discCount + index].reach;
  let direction = bodies[index].direction;
  var out: SurfaceOut;
  out.position = corner(v, inst.centre, select(0.0, inst.reach + r + 1.0, inst.reach > 0.0));
  out.profile = vec4f(inst.centre, inst.alpha2, inst.reach);
  out.flux = inst.flux;
  out.axes = vec4f(onScreen(bodies[index].axisU, direction), onScreen(bodies[index].axisV, direction)) * r;
  out.body = index;
  return out;
}

@fragment
fn surfaceFragment(in: SurfaceOut) -> @location(0) vec4f {
  let visibility = textureLoad(skyMask, vec2i(in.position.xy), 0).x;
  if (visibility <= 0.0) { discard; }
  let d = in.position.xy - in.profile.xy;
  let s = in.profile.z;
  let reach = in.profile.w;
  let weight = surfacePixel(vec2f(d.x, -d.y), Seen(in.axes.xy, in.axes.zw, s, reach, moffat(reach * reach, s), in.body));
  if (weight.x <= 0.0 && weight.y <= 0.0) { discard; }
  return in.flux * (max(vec4f(0.0), mix(vec4f(weight.x), vec4f(weight.y), bodies[in.body].response)) * visibility);
}
