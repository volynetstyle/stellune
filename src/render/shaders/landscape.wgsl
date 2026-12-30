// The landscape texture, built once at load (src/render/landscape.ts): its mip chain, then BC7 blocks of every level
// (astc.wgsl on devices without BC7).

// ---------------------------------------------------------------- mip levels
// A 2 × 2 box in linear light (the source is read through its sRGB view, the target written through one). Colour is
// weighted by coverage, straight alpha: the ground of a half-covered texel is the mean of its covered parts. Where
// nothing is covered the colour is the plain mean, the ground colour the build tool grew into the sky.
@group(0) @binding(0) var mipSource: texture_2d<f32>;
@group(0) @binding(1) var<uniform> mipStart: vec4u; // x: the row of the whole level where the source begins

@vertex
fn fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

@fragment
fn downsample(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(mipSource));
  let base = vec2i(position.xy) * 2 - vec2i(0, i32(mipStart.x));
  var plain = vec3f(0.0);
  var weighted = vec3f(0.0);
  var cover = 0.0;
  for (var k = 0; k < 4; k++) {
    let t = textureLoad(mipSource, min(base + vec2i(k & 1, k >> 1), size - 1), 0);
    plain += t.rgb;
    weighted += t.rgb * t.a;
    cover += t.a;
  }
  return vec4f(select(plain * 0.25, weighted / cover, cover > 1e-4), cover * 0.25);
}

// ---------------------------------------------------------------- BC7, modes 6, 5 and 4
// One 4 × 4 block per invocation. Mode 6: one subset, RGBA endpoints of 7 bits plus a p-bit each, 4-bit indices shared
// by colour and coverage; endpoints from the principal axis of the 16 texels (power iteration on their covariance),
// then one least-squares refit to the chosen indices, keeping whichever fits better. Where coverage varies (the
// outline of the land against the sky) it cannot follow colour on one line, so coverage gets indices of its own too:
// mode 5 (7-bit colour and 8-bit coverage endpoints, 2-bit indices each) and mode 4 (5-bit colour endpoints with 2-bit
// indices, 6-bit coverage endpoints with 3-bit indices: 8 levels for a block holding sky, ground and the antialiased
// edge between them). The block keeps the mode of least error; errors weigh coverage 4×.
// Whole coverage stays 255 and none stays 0. One step less, and the ground lets through 1/255 of what is behind it: of
// the Sun's disc that is still white. Modes 5 and 4 always can; in mode 6 coverage shares its p-bit with the colour.
// Encoded values are the stored sRGB bytes; the sampler decodes them after interpolation, as for RGBA8.
@group(0) @binding(0) var blockSource: texture_2d<f32>;            // one level, through its unorm view (bytes / 255)
@group(0) @binding(1) var<storage, read_write> blocks: array<vec4u>;
@group(0) @binding(2) var<uniform> part: vec4u;                    // blocks per buffer row (padded to 256 bytes); column and row where this part begins

const WEIGHTS = array<f32, 16>(0.0, 4.0, 9.0, 13.0, 17.0, 21.0, 26.0, 30.0, 34.0, 38.0, 43.0, 47.0, 51.0, 55.0, 60.0, 64.0);
const WEIGHTS2 = array<f32, 4>(0.0, 21.0, 43.0, 64.0);
const WEIGHTS3 = array<f32, 8>(0.0, 9.0, 18.0, 27.0, 37.0, 46.0, 55.0, 64.0);
const ERROR_WEIGHT = vec4f(1.0, 1.0, 1.0, 4.0);
/** The error of a texel that is no longer wholly covered, or wholly clear: more than any other error of a block. */
const LOST = 1e7;

struct Endpoint { q: vec4u, p: u32, value: vec4f };
const ANY = 2u;
/** The 7-bit endpoint and p-bit nearest an 8-bit colour; value = 2q + p. The p-bit is `bit`, or either for ANY. */
fn quantize(e: vec4f, bit: u32) -> Endpoint {
  var best = Endpoint(vec4u(0u), 0u, vec4f(0.0));
  var bestError = 1e30;
  for (var p = 0u; p < 2u; p++) {
    if (bit != ANY && p != bit) { continue; }
    let q = vec4u(clamp(round((e - f32(p)) * 0.5), vec4f(0.0), vec4f(127.0)));
    let value = vec4f(q * 2u + p);
    let d = value - e;
    if (dot(d, d) < bestError) { bestError = dot(d, d); best = Endpoint(q, p, value); }
  }
  return best;
}

struct Fit { a: Endpoint, b: Endpoint, indices: array<u32, 16>, error: f32 };
/** The nearest of the 16 interpolated colours for every texel, as the decoder computes them. */
fn assign(px: array<vec4f, 16>, a: Endpoint, b: Endpoint) -> Fit {
  var fit = Fit(a, b, array<u32, 16>(), 0.0);
  for (var i = 0u; i < 16u; i++) {
    var nearest = 1e30;
    for (var k = 0u; k < 16u; k++) {
      let c = floor(((64.0 - WEIGHTS[k]) * a.value + WEIGHTS[k] * b.value + 32.0) / 64.0);
      let d = c - px[i];
      let error = dot(d * ERROR_WEIGHT, d) + select(0.0, LOST, d.a != 0.0 && (px[i].a == 255.0 || px[i].a == 0.0));
      if (error < nearest) { nearest = error; fit.indices[i] = k; }
    }
    fit.error += nearest;
  }
  return fit;
}

/** Mode 5: colour endpoints of 7 bits (no p-bit, the top bit repeated), coverage endpoints of 8 bits. */
struct Mode5 { c0: vec3u, c1: vec3u, a0: u32, a1: u32, colour: array<u32, 16>, cover: array<u32, 16>, error: f32 };
fn expand7(q: vec3u) -> vec3f { return vec3f((q << vec3u(1u)) | (q >> vec3u(6u))); }
fn quantize7(e: vec3f) -> vec3u {
  var best = vec3u(0u);
  for (var c = 0u; c < 3u; c++) {
    let guess = i32(round(e[c] * 127.0 / 255.0));
    var bestError = 1e30;
    for (var k = max(guess - 1, 0); k <= min(guess + 1, 127); k++) {
      let v = f32((u32(k) << 1u) | (u32(k) >> 6u));
      if (abs(v - e[c]) < bestError) { bestError = abs(v - e[c]); best[c] = u32(k); }
    }
  }
  return best;
}
fn encodeMode5(px: array<vec4f, 16>, mean: vec3f, axis: vec3f, lo: f32, hi: f32) -> Mode5 {
  var t0 = 1e30;
  var t1 = -1e30;
  for (var i = 0u; i < 16u; i++) {
    let t = dot(px[i].rgb - mean, axis);
    t0 = min(t0, t);
    t1 = max(t1, t);
  }
  var m = Mode5(quantize7(clamp(mean + axis * t0, vec3f(0.0), vec3f(255.0))), quantize7(clamp(mean + axis * t1, vec3f(0.0), vec3f(255.0))),
                u32(lo), u32(hi), array<u32, 16>(), array<u32, 16>(), 0.0);
  let e0 = expand7(m.c0);
  let e1 = expand7(m.c1);
  for (var i = 0u; i < 16u; i++) {
    var nearest = 1e30;
    var nearestA = 1e30;
    for (var k = 0u; k < 4u; k++) {
      let w = WEIGHTS2[k];
      let d = floor(((64.0 - w) * e0 + w * e1 + 32.0) / 64.0) - px[i].rgb;
      if (dot(d, d) < nearest) { nearest = dot(d, d); m.colour[i] = k; }
      let a = floor(((64.0 - w) * lo + w * hi + 32.0) / 64.0) - px[i].a;
      if (a * a < nearestA) { nearestA = a * a; m.cover[i] = k; }
    }
    m.error += nearest + ERROR_WEIGHT.w * nearestA;
  }
  // The first index of each set is stored with one bit: swap endpoints so that it is 0 or 1.
  if (m.colour[0] >= 2u) {
    let c = m.c0;
    m.c0 = m.c1;
    m.c1 = c;
    for (var i = 0u; i < 16u; i++) { m.colour[i] = 3u - m.colour[i]; }
  }
  if (m.cover[0] >= 2u) {
    let a = m.a0;
    m.a0 = m.a1;
    m.a1 = a;
    for (var i = 0u; i < 16u; i++) { m.cover[i] = 3u - m.cover[i]; }
  }
  return m;
}

/** Mode 4 with rotation 0 and index selection 0: colour endpoints of 5 bits, 2-bit colour indices; coverage endpoints
 *  of 6 bits, 3-bit coverage indices. */
struct Mode4 { c0: vec3u, c1: vec3u, a0: u32, a1: u32, colour: array<u32, 16>, cover: array<u32, 16>, error: f32 };
fn expand5(q: vec3u) -> vec3f { return vec3f((q << vec3u(3u)) | (q >> vec3u(2u))); }
fn quantize5(e: vec3f) -> vec3u {
  var best = vec3u(0u);
  for (var c = 0u; c < 3u; c++) {
    let guess = i32(round(e[c] * 31.0 / 255.0));
    var bestError = 1e30;
    for (var k = max(guess - 1, 0); k <= min(guess + 1, 31); k++) {
      let v = f32((u32(k) << 3u) | (u32(k) >> 2u));
      if (abs(v - e[c]) < bestError) { bestError = abs(v - e[c]); best[c] = u32(k); }
    }
  }
  return best;
}
fn expand6(q: u32) -> f32 { return f32((q << 2u) | (q >> 4u)); }
fn quantize6(e: f32) -> u32 {
  let guess = i32(round(e * 63.0 / 255.0));
  var best = 0u;
  var bestError = 1e30;
  for (var k = max(guess - 1, 0); k <= min(guess + 1, 63); k++) {
    if (abs(expand6(u32(k)) - e) < bestError) { bestError = abs(expand6(u32(k)) - e); best = u32(k); }
  }
  return best;
}
fn encodeMode4(px: array<vec4f, 16>, mean: vec3f, axis: vec3f, lo: f32, hi: f32) -> Mode4 {
  var t0 = 1e30;
  var t1 = -1e30;
  for (var i = 0u; i < 16u; i++) {
    let t = dot(px[i].rgb - mean, axis);
    t0 = min(t0, t);
    t1 = max(t1, t);
  }
  var m = Mode4(quantize5(clamp(mean + axis * t0, vec3f(0.0), vec3f(255.0))), quantize5(clamp(mean + axis * t1, vec3f(0.0), vec3f(255.0))),
                quantize6(lo), quantize6(hi), array<u32, 16>(), array<u32, 16>(), 0.0);
  let e0 = expand5(m.c0);
  let e1 = expand5(m.c1);
  let a0 = expand6(m.a0);
  let a1 = expand6(m.a1);
  for (var i = 0u; i < 16u; i++) {
    var nearest = 1e30;
    for (var k = 0u; k < 4u; k++) {
      let w = WEIGHTS2[k];
      let d = floor(((64.0 - w) * e0 + w * e1 + 32.0) / 64.0) - px[i].rgb;
      if (dot(d, d) < nearest) { nearest = dot(d, d); m.colour[i] = k; }
    }
    var nearestA = 1e30;
    for (var k = 0u; k < 8u; k++) {
      let w = WEIGHTS3[k];
      let a = floor(((64.0 - w) * a0 + w * a1 + 32.0) / 64.0) - px[i].a;
      if (a * a < nearestA) { nearestA = a * a; m.cover[i] = k; }
    }
    m.error += nearest + ERROR_WEIGHT.w * nearestA;
  }
  // The first index of each set is stored without its top bit: swap endpoints so that it is 0.
  if (m.colour[0] >= 2u) {
    let c = m.c0;
    m.c0 = m.c1;
    m.c1 = c;
    for (var i = 0u; i < 16u; i++) { m.colour[i] = 3u - m.colour[i]; }
  }
  if (m.cover[0] >= 4u) {
    let a = m.a0;
    m.a0 = m.a1;
    m.a1 = a;
    for (var i = 0u; i < 16u; i++) { m.cover[i] = 7u - m.cover[i]; }
  }
  return m;
}

fn put(words: ptr<function, array<u32, 4>>, at: u32, value: u32, bits: u32) {
  let word = at / 32u;
  let shift = at % 32u;
  (*words)[word] |= value << shift;
  if (shift + bits > 32u) { (*words)[word + 1u] |= value >> (32u - shift); }
}

@compute @workgroup_size(8, 8)
fn encodeBlocks(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(blockSource);
  let count = (size + 3u) / 4u;
  let block = id.xy + part.yz;
  if (any(block >= count)) { return; }
  var px: array<vec4f, 16>;
  var mean = vec4f(0.0);
  var lo = vec4f(255.0);
  var hi = vec4f(0.0);
  for (var i = 0u; i < 16u; i++) {
    let p = min(block * 4u + vec2u(i & 3u, i >> 2u), size - 1u);
    px[i] = round(textureLoad(blockSource, p, 0) * 255.0);
    mean += px[i];
    lo = min(lo, px[i]);
    hi = max(hi, px[i]);
  }
  mean *= 1.0 / 16.0;
  var cov = mat4x4f();
  for (var i = 0u; i < 16u; i++) {
    let d = px[i] - mean;
    cov += mat4x4f(d * d.x, d * d.y, d * d.z, d * d.w);
  }
  var axis = hi - lo;
  for (var k = 0; k < 8; k++) {
    let next = cov * axis;
    let n = length(next);
    if (n < 1e-6) { break; }
    axis = next / n;
  }
  if (length(axis) < 1e-6) { axis = vec4f(0.5); } else { axis = normalize(axis); }
  var t0 = 1e30;
  var t1 = -1e30;
  for (var i = 0u; i < 16u; i++) {
    let t = dot(px[i] - mean, axis);
    t0 = min(t0, t);
    t1 = max(t1, t);
  }
  // Coverage that is the same all over the block decides the p-bit.
  var bit = ANY;
  if (lo.a == 255.0) { bit = 1u; }
  if (hi.a == 0.0) { bit = 0u; }
  var fit = assign(px, quantize(clamp(mean + axis * t0, vec4f(0.0), vec4f(255.0)), bit),
                   quantize(clamp(mean + axis * t1, vec4f(0.0), vec4f(255.0)), bit));

  // Least squares: the endpoints that best reproduce the texels with these indices.
  var a00 = 0.0;
  var a01 = 0.0;
  var a11 = 0.0;
  var b0 = vec4f(0.0);
  var b1 = vec4f(0.0);
  for (var i = 0u; i < 16u; i++) {
    let w = WEIGHTS[fit.indices[i]] / 64.0;
    a00 += (1.0 - w) * (1.0 - w);
    a01 += w * (1.0 - w);
    a11 += w * w;
    b0 += (1.0 - w) * px[i];
    b1 += w * px[i];
  }
  let det = a00 * a11 - a01 * a01;
  if (det > 1e-6) {
    let e0 = clamp((a11 * b0 - a01 * b1) / det, vec4f(0.0), vec4f(255.0));
    let e1 = clamp((a00 * b1 - a01 * b0) / det, vec4f(0.0), vec4f(255.0));
    let refit = assign(px, quantize(e0, bit), quantize(e1, bit));
    if (refit.error < fit.error) { fit = refit; }
  }

  var words = array<u32, 4>(0u, 0u, 0u, 0u);
  if (hi.a > lo.a) {
    // Mode 5 on the principal axis of the colours alone.
    var rgbCov = mat3x3f();
    for (var i = 0u; i < 16u; i++) {
      let d = px[i].rgb - mean.rgb;
      rgbCov += mat3x3f(d * d.x, d * d.y, d * d.z);
    }
    var rgbAxis = hi.rgb - lo.rgb;
    for (var k = 0; k < 8; k++) {
      let next = rgbCov * rgbAxis;
      if (length(next) < 1e-6) { break; }
      rgbAxis = normalize(next);
    }
    if (length(rgbAxis) < 1e-6) { rgbAxis = vec3f(0.57735); } else { rgbAxis = normalize(rgbAxis); }
    let m = encodeMode5(px, mean.rgb, rgbAxis, lo.a, hi.a);
    let m4 = encodeMode4(px, mean.rgb, rgbAxis, lo.a, hi.a);
    if (m4.error < fit.error && m4.error < m.error) {
      put(&words, 0u, 16u, 5u); // mode 4: four zero bits, then a one; rotation 0, index selection 0
      for (var c = 0u; c < 3u; c++) {
        put(&words, 8u + 10u * c, m4.c0[c], 5u);
        put(&words, 13u + 10u * c, m4.c1[c], 5u);
      }
      put(&words, 38u, m4.a0, 6u);
      put(&words, 44u, m4.a1, 6u);
      put(&words, 50u, m4.colour[0], 1u);
      put(&words, 81u, m4.cover[0], 2u);
      for (var i = 1u; i < 16u; i++) {
        put(&words, 49u + 2u * i, m4.colour[i], 2u);
        put(&words, 80u + 3u * i, m4.cover[i], 3u);
      }
      blocks[id.y * part.x + id.x] = vec4u(words[0], words[1], words[2], words[3]);
      return;
    }
    if (m.error < fit.error) {
      put(&words, 0u, 32u, 6u); // mode 5: five zero bits, then a one; rotation 0
      for (var c = 0u; c < 3u; c++) {
        put(&words, 8u + 14u * c, m.c0[c], 7u);
        put(&words, 15u + 14u * c, m.c1[c], 7u);
      }
      put(&words, 50u, m.a0, 8u);
      put(&words, 58u, m.a1, 8u);
      put(&words, 66u, m.colour[0], 1u);
      put(&words, 97u, m.cover[0], 1u);
      for (var i = 1u; i < 16u; i++) {
        put(&words, 65u + 2u * i, m.colour[i], 2u);
        put(&words, 96u + 2u * i, m.cover[i], 2u);
      }
      blocks[id.y * part.x + id.x] = vec4u(words[0], words[1], words[2], words[3]);
      return;
    }
  }

  // The first index is stored with 3 bits: its top bit must be 0, so swap the endpoints if needed.
  if (fit.indices[0] >= 8u) {
    let a = fit.a;
    fit.a = fit.b;
    fit.b = a;
    for (var i = 0u; i < 16u; i++) { fit.indices[i] = 15u - fit.indices[i]; }
  }
  put(&words, 0u, 64u, 7u); // mode 6: six zero bits, then a one
  for (var c = 0u; c < 4u; c++) {
    put(&words, 7u + 14u * c, fit.a.q[c], 7u);
    put(&words, 14u + 14u * c, fit.b.q[c], 7u);
  }
  put(&words, 63u, fit.a.p, 1u);
  put(&words, 64u, fit.b.p, 1u);
  put(&words, 65u, fit.indices[0], 3u);
  for (var i = 1u; i < 16u; i++) { put(&words, 64u + 4u * i, fit.indices[i], 4u); }
  blocks[id.y * part.x + id.x] = vec4u(words[0], words[1], words[2], words[3]);
}
