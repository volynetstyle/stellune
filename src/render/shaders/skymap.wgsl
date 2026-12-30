// The sky as seen from the observer, in direction space (requires common.wgsl).
// u: azimuth from north toward east; v: elevation, row 0 at the zenith, e = sign(s)·s²·π/2 with s = 1 − 2v, so the
// rows crowd around the horizon where the sky changes fastest.
//
// It is put together from the slices of skytable.wgsl. Every direction of a frame lies between the same slices, those
// around the height of its source, and takes the same share of each: first those skies are mixed into one (mixSkies),
// then it is laid around the azimuth of the source (skyMap). The light of a frame costs no step along a ray.

/** A source: the four slices around its height and the share of each root, the XYZV of its sky from the Sun's (relight.ts),
 *  where it is seen, and its azimuth. */
struct Lit { slices: vec4u, shares: vec4f, colour: mat4x4f, direction: vec3f, azimuth: f32 };
struct SkySources { sun: Lit, moon: Lit, aerosolG: f32, _pad0: f32, _pad1: f32, _pad2: f32 };
@group(0) @binding(0) var<uniform> sources: SkySources;
@group(0) @binding(1) var<storage, read> slices: array<vec4u>;            // skytable.wgsl
@group(0) @binding(2) var<storage, read> night: array<vec4f, 256>;        // per row: what comes without either source
@group(0) @binding(3) var<storage, read_write> skies: array<vec4f>;       // per texel of a slice: Sun smooth, haze; Moon
@group(0) @binding(4) var skyOut: texture_storage_2d<rgba32float, write>;
@group(0) @binding(5) var<storage, read> tiles: array<u32>;

const COLUMNS = 33u;
const SLICE = 256u * COLUMNS;
const KEPT_LEAST = -28.0;
const KEPT_OCTAVES = 48.0;

fn shines(lit: Lit) -> bool { return any(lit.shares != vec4f(0.0)); }

/** The fourth roots of what a slice holds (kept in skytable.wgsl). */
fn roots(kept: vec2u) -> vec4f {
  let place = vec4f(unpack2x16unorm(kept.x), unpack2x16unorm(kept.y));
  return select(exp2((KEPT_LEAST + KEPT_OCTAVES * place) / 4.0), vec4f(0.0), place == vec4f(0.0));
}
/** The light of a fourth root. */
fn unrooted(root: vec4f) -> vec4f { let square = root * root; return square * square; }

/** The sky of a source between its slices at one of their texels: its smooth light, and that of the haze over its phase. */
fn mixed(lit: Lit, texel: u32) -> mat2x4f {
  var root = mat2x4f();
  for (var k = 0u; k < 4u; k++) {
    let kept = slices[lit.slices[k] * SLICE + texel];
    root += lit.shares[k] * mat2x4f(roots(kept.xy), roots(kept.zw));
  }
  let smoothly = unrooted(max(root[0], vec4f(0.0)));
  let haze = unrooted(max(root[1], vec4f(0.0)));
  return mat2x4f(max(lit.colour * smoothly, vec4f(0.0)), max(lit.colour * haze, vec4f(0.0)));
}

/** x: 64 texels of a quarter of the rows, y: which quarter. */
@compute @workgroup_size(64)
fn mixSkies(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
  let texel = (group.y * COLUMNS + group.x) * 64u + i;
  var sun = mat2x4f();
  var moon = mat2x4f();
  if (shines(sources.sun)) { sun = mixed(sources.sun, texel); }
  if (shines(sources.moon)) { moon = mixed(sources.moon, texel); }
  skies[4u * texel] = sun[0] + night[texel / COLUMNS];
  skies[4u * texel + 1u] = sun[1];
  skies[4u * texel + 2u] = moon[0];
  skies[4u * texel + 3u] = moon[1];
}

/** The sky of a source in a direction, between four of its columns. `which`: 0 for the Sun, 2 for the Moon. */
fn around(lit: Lit, which: u32, row: u32, azimuth: f32, dir: vec3f) -> vec4f {
  // It is the same on both sides of the source.
  let turn = abs(fract((azimuth - lit.azimuth) / (2.0 * PI) + 0.5) - 0.5) * 2.0 * f32(COLUMNS - 1u);
  let i = min(u32(turn), COLUMNS - 2u);
  let f = turn - f32(i);
  let column = vec4u(select(i - 1u, 1u, i == 0u), i, i + 1u, select(i + 2u, i, i == COLUMNS - 2u));
  // The cubic through four even points.
  let share = vec4f(-f * (f - 1.0) * (f - 2.0) / 6.0, 0.5 * (f + 1.0) * (f - 1.0) * (f - 2.0),
                    -0.5 * (f + 1.0) * f * (f - 2.0), (f + 1.0) * f * (f - 1.0) / 6.0);
  var smoothly = vec4f(0.0);
  var haze = vec4f(0.0);
  for (var k = 0u; k < 4u; k++) {
    let at = 4u * (row * COLUMNS + column[k]) + which;
    smoothly += share[k] * skies[at];
    haze += share[k] * skies[at + 1u];
  }
  return max(smoothly + haze * phaseAerosol(dot(dir, lit.direction), sources.aerosolG), vec4f(0.0));
}

@compute @workgroup_size(8, 8)
fn skyMap(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) id: vec3u,
          @builtin(local_invocation_index) index: u32) {
  let tileId = tiles[group.x];
  let meter = tileId >= 2048u;
  var p = vec2u(tileId % 64u, tileId / 64u) * 8u + id.xy;
  // Exact texels read by adapt.wgsl on a 512 × 256 map. Only the meter
  // groups write these, even where they overlap a visible tile.
  if (meter) {
    let i = (tileId - 2048u) * 64u + index;
    p = vec2u((i % 64u) * 8u + 4u, (i / 64u) * 4u + 2u);
  }
  let sampled = p.y < 128u && p.x % 8u == 4u && p.y % 4u == 2u;
  if (sampled && !meter) { return; }
  let uv = (vec2f(p) + 0.5) / vec2f(textureDimensions(skyOut));
  let azimuth = uv.x * 2.0 * PI;
  let s = 1.0 - 2.0 * uv.y;
  let e = sign(s) * s * s * 0.5 * PI;
  let dir = vec3f(sin(azimuth) * cos(e), cos(azimuth) * cos(e), sin(e));
  var light = around(sources.sun, 0u, p.y, azimuth, dir);
  if (shines(sources.moon)) { light += around(sources.moon, 2u, p.y, azimuth, dir); }
  textureStore(skyOut, p, light);
}
