// The landscape texture in ASTC 4 × 4, for devices without BC7, as phones. One block per invocation, at 8 bits a texel
// like BC7. All blocks have one partition and a weight per texel. Where the land covers the block: RGB endpoints of 192
// levels and 16 weights. Elsewhere the best of three: RGBA with 48 levels and 16 weights, with 192 levels and 8 weights,
// or with 48 levels and 4 weights for colour and 4 more for coverage, which follows the outline of the land on its own.
// Errors weigh coverage 4×, and whole coverage stays 255 and none 0, as for BC7. The last kind always can, but its 4
// weights miss what is between them by up to 43. So the first kind is also tried with its 16 weights led by coverage.
// Khronos Data Format Specification 1.3, §23.
@group(0) @binding(0) var blockSource: texture_2d<f32>;            // one level, through its unorm view (bytes / 255)
@group(0) @binding(1) var<storage, read_write> blocks: array<vec4u>;
@group(0) @binding(2) var<uniform> part: vec4u;                    // blocks per buffer row (padded to 256 bytes); column and row where this part begins
@group(0) @binding(3) var<storage, read> tables: array<u32>;       // src/render/astc.ts

const LEVELS_192 = 0u;
const LEVELS_48 = 256u;
const TRITS = 512u;
const COLOUR = vec4f(1.0, 1.0, 1.0, 0.0);
const COVERAGE = vec4f(0.0, 0.0, 0.0, 4.0);
/** The error of a texel that is no longer wholly covered, or wholly clear: more than any other error of a block. */
const LOST = 1e7;

/** Endpoints as table entries, the weights' indices, and the error. */
struct Line { a: vec4u, b: vec4u, index: array<u32, 16>, error: f32 };

/** A weight of `last` + 1 steps as the decoder expands it, 0 to 64. */
fn weight(i: u32, last: u32) -> f32 {
  var w = i * 21u;
  if (last == 15u) { w = (i << 2u) | (i >> 2u); }
  if (last == 7u) { w = (i << 3u) | i; }
  return f32(w + select(0u, 1u, w > 32u));
}
fn value(q: vec4u) -> vec4f { return vec4f(q >> vec4u(16u)); }
/** The decoder's interpolation for sRGB textures: 16 bits, of which the upper 8 are the result. */
fn decoded(a: vec4f, b: vec4f, w: f32) -> vec4f {
  return floor(floor(((a * 256.0 + 128.0) * (64.0 - w) + (b * 256.0 + 128.0) * w + 32.0) / 64.0) / 256.0);
}

/** The nearest weight of every texel on the line from a to b, for the channels of `mask`. */
fn fitLine(px: array<vec4f, 16>, a: vec4f, b: vec4f, levels: u32, last: u32, mask: vec4f) -> Line {
  let p = vec4u(clamp(round(a), vec4f(0.0), vec4f(255.0)));
  let q = vec4u(clamp(round(b), vec4f(0.0), vec4f(255.0)));
  var line: Line;
  line.a = vec4u(tables[levels + p.x], tables[levels + p.y], tables[levels + p.z], tables[levels + p.w]);
  line.b = vec4u(tables[levels + q.x], tables[levels + q.y], tables[levels + q.z], tables[levels + q.w]);
  let first = value(line.a);
  let second = value(line.b);
  let d = (second - first) * mask;
  let inverse = f32(last) / max(dot(d, second - first), 1e-6);
  for (var i = 0u; i < 16u; i++) {
    let k = u32(clamp(round(dot(px[i] - first, d) * inverse), 0.0, f32(last)));
    line.index[i] = k;
    line.error += missed(px[i], decoded(first, second, weight(k, last)), mask);
  }
  return line;
}
/** The error of one texel, for the channels of `mask`. */
fn missed(texel: vec4f, got: vec4f, mask: vec4f) -> f32 {
  let e = got - texel;
  // Four weights can miss a coverage by a sixth of its range. Rather lose some colour there than a visible edge.
  let far = max(abs(e.a) - 36.0, 0.0) * mask.a;
  let lost = mask.a > 0.0 && e.a != 0.0 && (texel.a == 255.0 || texel.a == 0.0);
  return dot(e * mask, e) + 1000.0 * far * far + select(0.0, LOST, lost);
}
/** Least squares: the endpoints that best reproduce the texels with these weights. `found` is whether there are any. */
struct Ends { a: vec4f, b: vec4f, found: bool };
fn bestEnds(px: array<vec4f, 16>, line: Line, last: u32) -> Ends {
  var aa = 0.0;
  var ab = 0.0;
  var bb = 0.0;
  var pa = vec4f(0.0);
  var pb = vec4f(0.0);
  for (var i = 0u; i < 16u; i++) {
    let w = weight(line.index[i], last) / 64.0;
    aa += (1.0 - w) * (1.0 - w);
    ab += w * (1.0 - w);
    bb += w * w;
    pa += (1.0 - w) * px[i];
    pb += w * px[i];
  }
  let det = aa * bb - ab * ab;
  if (det <= 1e-6) { return Ends(pa, pb, false); }
  return Ends((bb * pa - ab * pb) / det, (aa * pb - ab * pa) / det, true);
}
/** The line with those endpoints, if it does better. */
fn refine(px: array<vec4f, 16>, line: Line, levels: u32, last: u32, mask: vec4f) -> Line {
  let ends = bestEnds(px, line, last);
  if (!ends.found) { return line; }
  let better = fitLine(px, ends.a, ends.b, levels, last, mask);
  if (better.error < line.error) { return better; }
  return line;
}
/** 16 weights that follow coverage alone, from its least to its greatest, and the colours that fit them best. */
fn ledByCoverage(px: array<vec4f, 16>, least: f32, most: f32, mask: vec4f) -> Line {
  var line = fitLine(px, vec4f(least), vec4f(most), LEVELS_48, 15u, COVERAGE);
  let ends = bestEnds(px, line, 15u);
  if (!ends.found) { line.error = 1e30; return line; }
  let p = vec3u(clamp(round(ends.a.rgb), vec3f(0.0), vec3f(255.0)));
  let q = vec3u(clamp(round(ends.b.rgb), vec3f(0.0), vec3f(255.0)));
  line.a = vec4u(tables[LEVELS_48 + p.x], tables[LEVELS_48 + p.y], tables[LEVELS_48 + p.z], line.a.w);
  line.b = vec4u(tables[LEVELS_48 + q.x], tables[LEVELS_48 + q.y], tables[LEVELS_48 + q.z], line.b.w);
  line.error = 0.0;
  for (var i = 0u; i < 16u; i++) { line.error += missed(px[i], decoded(value(line.a), value(line.b), weight(line.index[i], 15u)), mask); }
  return line;
}

struct Axis { mean: vec4f, direction: vec4f, least: f32, most: f32 };
/** The principal axis of the texels in the channels of `mask` (power iteration), and how far they reach along it. */
fn principal(px: array<vec4f, 16>, mask: vec4f) -> Axis {
  var mean = vec4f(0.0);
  var lo = vec4f(255.0);
  var hi = vec4f(0.0);
  for (var i = 0u; i < 16u; i++) {
    mean += px[i] / 16.0;
    lo = min(lo, px[i]);
    hi = max(hi, px[i]);
  }
  var cov = mat4x4f();
  for (var i = 0u; i < 16u; i++) {
    let d = (px[i] - mean) * mask;
    cov += mat4x4f(d * d.x, d * d.y, d * d.z, d * d.w);
  }
  var axis = (hi - lo) * mask;
  for (var k = 0; k < 8; k++) {
    let next = cov * axis;
    let n = length(next);
    if (n < 1e-6) { break; }
    axis = next / n;
  }
  if (length(axis) < 1e-6) { axis = mask; }
  axis = normalize(axis);
  var out = Axis(mean, axis, 1e30, -1e30);
  for (var i = 0u; i < 16u; i++) {
    let t = dot(px[i] - mean, axis);
    out.least = min(out.least, t);
    out.most = max(out.most, t);
  }
  return out;
}

fn put(words: ptr<function, array<u32, 4>>, at: u32, bits: u32, count: u32) {
  let word = at / 32u;
  let shift = at % 32u;
  (*words)[word] |= bits << shift;
  if (shift + count > 32u) { (*words)[word + 1u] |= bits >> (32u - shift); }
}
/** Weights fill the block from its last bit down, each with its low bit first. */
fn putWeight(words: ptr<function, array<u32, 4>>, n: u32, index: u32, bits: u32) {
  put(words, 128u - bits * (n + 1u), reverseBits(index) >> (32u - bits), bits);
}
/** The first `count` endpoint values, after the 17 bits of the block's header: `bits` bits each, trits between them. */
fn putEndpoints(words: ptr<function, array<u32, 4>>, a: vec4u, b: vec4u, count: u32, bits: u32) {
  var at = 17u;
  for (var group = 0u; group < count; group += 5u) {
    var sum = 0u;
    var place = 1u;
    let end = min(group + 5u, count);
    for (var i = group; i < end; i++) {
      sum += place * ((select(a[i / 2u], b[i / 2u], (i & 1u) == 1u) >> 8u) & 3u);
      place *= 3u;
    }
    var t = tables[TRITS + sum];
    for (var i = group; i < end; i++) {
      put(words, at, select(a[i / 2u], b[i / 2u], (i & 1u) == 1u) & 0xffu, bits);
      at += bits;
      let width = select(2u, 1u, i - group == 2u || i - group == 4u);
      put(words, at, t & ((1u << width) - 1u), width);
      t >>= width;
      at += width;
    }
  }
}
/** The decoder takes endpoints whose second colour is darker for another encoding. */
fn reversed(line: Line) -> bool { return dot(value(line.b) - value(line.a), COLOUR) < 0.0; }

@compute @workgroup_size(8, 8)
fn encodeBlocks(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(blockSource);
  let count = (size + 3u) / 4u;
  let block = id.xy + part.yz;
  if (any(block >= count)) { return; }
  var px: array<vec4f, 16>;
  var least = 255.0;
  for (var i = 0u; i < 16u; i++) {
    let p = min(block * 4u + vec2u(i & 3u, i >> 2u), size - 1u);
    px[i] = round(textureLoad(blockSource, p, 0) * 255.0);
    least = min(least, px[i].a);
  }
  var words = array<u32, 4>(0u, 0u, 0u, 0u);

  if (least == 255.0) {
    let axis = principal(px, COLOUR);
    var line = fitLine(px, axis.mean + axis.direction * axis.least, axis.mean + axis.direction * axis.most, LEVELS_192, 15u, COLOUR);
    line = refine(px, line, LEVELS_192, 15u, COLOUR);
    let swap = reversed(line);
    put(&words, 0u, 0x242u | (8u << 13u), 17u); // 4 × 4 weights of 4 bits; RGB endpoints
    putEndpoints(&words, select(line.a, line.b, swap), select(line.b, line.a, swap), 6u, 6u);
    for (var i = 0u; i < 16u; i++) { putWeight(&words, i, select(line.index[i], 15u - line.index[i], swap), 4u); }
  } else {
    let axis = principal(px, vec4f(1.0));
    let start = axis.mean + axis.direction * axis.least;
    let end = axis.mean + axis.direction * axis.most;
    let mask = COLOUR + COVERAGE;
    var smooth16 = refine(px, fitLine(px, start, end, LEVELS_48, 15u, mask), LEVELS_48, 15u, mask);
    let exact8 = refine(px, fitLine(px, start, end, LEVELS_192, 7u, mask), LEVELS_192, 7u, mask);
    // Colour on its own axis, coverage from its least to its greatest.
    let own = principal(px, COLOUR);
    var colour = fitLine(px, own.mean + own.direction * own.least, own.mean + own.direction * own.most, LEVELS_48, 3u, COLOUR);
    colour = refine(px, colour, LEVELS_48, 3u, COLOUR);
    var most = 0.0;
    for (var i = 0u; i < 16u; i++) { most = max(most, px[i].a); }
    var coverage = fitLine(px, vec4f(least), vec4f(most), LEVELS_48, 3u, COVERAGE);
    coverage = refine(px, coverage, LEVELS_48, 3u, COVERAGE);
    let led = ledByCoverage(px, least, most, mask);
    if (led.error < smooth16.error) { smooth16 = led; }
    if (colour.error + coverage.error < min(smooth16.error, exact8.error)) {
      let swap = reversed(colour);
      let a = vec4u(colour.a.rgb, coverage.a.a);
      let b = vec4u(colour.b.rgb, coverage.b.a);
      put(&words, 0u, 0x442u | (12u << 13u), 17u); // 4 × 4 pairs of weights of 2 bits; RGBA endpoints
      putEndpoints(&words, select(a, b, swap), select(b, a, swap), 8u, 4u);
      put(&words, 62u, 3u, 2u); // the second weight is for coverage
      for (var i = 0u; i < 16u; i++) {
        putWeight(&words, 2u * i, select(colour.index[i], 3u - colour.index[i], swap), 2u);
        putWeight(&words, 2u * i + 1u, select(coverage.index[i], 3u - coverage.index[i], swap), 2u);
      }
    } else if (exact8.error < smooth16.error) {
      let swap = reversed(exact8);
      put(&words, 0u, 0x53u | (12u << 13u), 17u); // 4 × 4 weights of 3 bits; RGBA endpoints
      putEndpoints(&words, select(exact8.a, exact8.b, swap), select(exact8.b, exact8.a, swap), 8u, 6u);
      for (var i = 0u; i < 16u; i++) { putWeight(&words, i, select(exact8.index[i], 7u - exact8.index[i], swap), 3u); }
    } else {
      let swap = reversed(smooth16);
      put(&words, 0u, 0x242u | (12u << 13u), 17u); // 4 × 4 weights of 4 bits; RGBA endpoints
      putEndpoints(&words, select(smooth16.a, smooth16.b, swap), select(smooth16.b, smooth16.a, swap), 8u, 4u);
      for (var i = 0u; i < 16u; i++) { putWeight(&words, i, select(smooth16.index[i], 15u - smooth16.index[i], swap), 4u); }
    }
  }
  blocks[id.y * part.x + id.x] = vec4u(words[0], words[1], words[2], words[3]);
}
