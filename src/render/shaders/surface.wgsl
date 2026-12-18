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

/** The share of the body's flux in the pixel at d from its centre (pixels, y up). */
fn surfacePixel(d: vec2f, view: Seen) -> f32 {
  let b = view.body;
  let s = view.s;
  let shape = bodies[b].moments;
  let radius = length(view.u);
  let toCentre = d - shape.x * view.u - shape.y * view.v;
  let far2 = dot(toCentre, toCentre);
  let reach2 = view.reach * view.reach;
  if (radius * radius < FAR_RATIO * (s + far2)) {
    if (far2 >= reach2) { return 0.0; }
    let q = s + far2;
    return moffatPixel(toCentre, s) + moffat(far2, s) * 6.0 * shape.z * radius * radius * (3.0 * far2 - s) / (q * q) - view.edge;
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
  let detailed = SURFACE_DETAIL && bodies[b].terms.y + bodies[b].terms.z > 0u;
  // Columns of the inverse transpose of [u v]: the gradient in pixels of a function of (u, v).
  let turn = height * radius;
  let grad = mat2x2f(vec2f(view.v.y, -view.v.x) / turn, vec2f(-view.u.y, view.u.x) / turn);
  let widths = min(radius, abs(height)) / sqrt(s);
  // Variance per axis of each Gaussian share of the profile, with the pixel's. A wave keeps the most where it is
  // seen face on. Where even that is below 1 % of its amplitude, no finer term is looked at.
  let spread = 2.0 * SPREADS * s + 1.0 / 12.0;
  let finest = 35.0 * area / spread.x;
  let nodes = select(0.0, NODE_LIMIT, widths < LOCAL_RADII);
  var detail = 1.0;
  if (detailed) {
    // Off the disc or beyond the terminator the profile gathers the nearest lit part.
    let rim = 1.0 - 0.5 / max(widths, 1.0);
    var p = vec2f(u0, v0) * min(1.0, rim / sqrt(max(rho2, 1e-12)));
    let h = sqrt(max(0.0, 1.0 - p.y * p.y));
    p.x = max(p.x, h * (1.0 - versine));
    detail = surfaceDetail(b, vec3f(p, sqrt(max(0.0, 1.0 - dot(p, p)))), grad, spread, true, nodes, finest);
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
      return max(0.0, light - rate * curve * (0.25 * s + 1.0 / 24.0)) * held * detail * unit;
    }
  }
  // Chords within reach of the pixel, as offsets z across and x along.
  let z0 = max(-abs(height) - y, -view.reach);
  let z1 = min(abs(height) - y, view.reach);
  if (z1 <= z0) { return 0.0; }
  let edgeScale = 1.0 / (s + reach2);
  let outer = marginalSpan(z0, z1, s);
  let atNodes = detailed && nodes > 0.0;
  var total = 0.0;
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
    var chord = 0.0;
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
      var light = surfaceLight(source, u, v, w);
      if (atNodes) { light *= surfaceDetail(b, vec3f(u, v, w), grad, spread, false, 0.0, nodes); }
      chord += weight * WEIGHTS_U[k] * light * pixelFactor(e * along + z * across, s, edgeScale);
    }
    total += chord * keep * outer.y * WEIGHTS_V[select(i, 9u - i, mirror)];
  }
  // ¾ and 8/(3π): the marginals of the Moffat profile with β = 3.
  return max(0.0, total) * (2.0 / PI) * unit * detail;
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
  let r = drawn[pf.planetCount + index].reach;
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
  if (weight <= 0.0) { discard; }
  return in.flux * (weight * visibility);
}
