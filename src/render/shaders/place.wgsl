// What each place of the retina adapts to (requires common.wgsl, eye.wgsl, light.wgsl), in a frame that has just been
// drawn. One state of the whole eye would show the full Moon at night as a white hole: its retina there answers to the
// Moon. So does any light that is bright and fills a place. This finds such light by its luminance and its extent alone.
//   light:  in cells of 4 CSS pixels, e = (L/M − 2)⁺ of every pixel, how far it goes past twice what the whole eye is
//           adapted to (M), and the light itself weighted by it;
//   places: D = g ∗ e and F = g ∗ (e L) / D, with g the pooling Gaussian of light adaptation (meter.wgsl). D/F is the part
//           of the pooling area that this light fills. From 3 to 5 % of it the place starts to answer: a star never
//           fills that much. It is asked to adapt to F / 4.4: the display then shows the light as light, below white;
//   total:  what the eye as a whole gets from a magnified frame, for its next state (adapt.wgsl).
// Magnified, the brightness of the whole frame counts as F in the place of the surroundings that are gone, as in adapt.wgsl.
// There is no memory: this gain of the retina settles in a tenth of a second, and the gaze goes with what moves.
// The numbers 2, 3 %, 5 % and 4.4 are choices of the display.
@group(1) @binding(0) var<storage, read_write> cells: array<vec4f>;   // the means of e, e Y, e V′ over each cell
@group(1) @binding(1) var<storage, read_write> rows: array<vec4f>;    // the same, pooled along the rows
@group(1) @binding(2) var<storage, read_write> places: array<vec2f>;  // photopic and scotopic luminance asked of each place, zero of most
@group(1) @binding(3) var<storage, read_write> sums: array<vec4f>;    // two per workgroup of cells
@group(1) @binding(4) var<storage, read_write> total: array<vec4f, 2>;  // Σ e, Σ e Y, Σ e V′; Σ ln Y, Σ ln V′, cells

const BRIGHT: f32 = 2.0;
const FILLS = vec2f(0.03, 0.05);
const HEADROOM: f32 = 4.4;
const DARKEST: f32 = 1e-6;

fn grid() -> vec2u { return vec2u(display.places.xy); }
fn eyeM() -> f32 { return select(1.0, adaptation[3], display.mesopic > 0.5); }

var<workgroup> parts: array<array<vec4f, 2>, 64>;

@compute @workgroup_size(8, 8)
fn placeLight(@builtin(workgroup_id) group: vec3u, @builtin(num_workgroups) groups: vec3u,
              @builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  var mine = array<vec4f, 2>(vec4f(0.0), vec4f(0.0));
  if (all(id.xy < grid())) {
    let side = u32(display.places.z);
    let first = id.xy * side;
    let end = min(first + side, textureDimensions(scene));
    let m = eyeM();
    let bright = BRIGHT * mesopicLuminance(adaptation[1], adaptation[2], m);
    // The glare is smooth: once per cell.
    let stray = strayLightAt(0.5 * vec2f(first + end));
    var beyond = vec3f(0.0);
    var light = vec2f(0.0);
    for (var y = first.y; y < end.y; y++) { for (var x = first.x; x < end.x; x++) {
      let s = max(drawnLight(vec2i(vec2u(x, y))) + stray, vec4f(0.0)).yw;
      let e = max(mesopicLuminance(s.x, s.y, m) / bright - 1.0, 0.0) * BRIGHT;
      beyond += e * vec3f(1.0, s);
      light += s;
    } }
    let pixels = f32((end.x - first.x) * (end.y - first.y));
    beyond /= pixels;
    cells[id.y * grid().x + id.x] = vec4f(beyond, 0.0);
    mine = array<vec4f, 2>(vec4f(beyond, 0.0), vec4f(log(max(light / pixels, vec2f(DARKEST))), 1.0, 0.0));
  }
  parts[lane] = mine;
  workgroupBarrier();
  if (lane != 0u) { return; }
  var sum = array<vec4f, 2>(vec4f(0.0), vec4f(0.0));
  for (var i = 0u; i < 64u; i++) { sum[0] += parts[i][0]; sum[1] += parts[i][1]; }
  let at = 2u * (group.y * groups.x + group.x);
  sums[at] = sum[0];
  sums[at + 1u] = sum[1];
}

/** Only for a magnified view: to the naked eye neither part of it counts. */
@compute @workgroup_size(64)
fn placeTotal(@builtin(local_invocation_index) lane: u32) {
  let groups = (grid() + 7u) / 8u;
  var sum = array<vec4f, 2>(vec4f(0.0), vec4f(0.0));
  for (var i = lane; i < groups.x * groups.y; i += 64u) { sum[0] += sums[2u * i]; sum[1] += sums[2u * i + 1u]; }
  parts[lane] = sum;
  workgroupBarrier();
  if (lane != 0u) { return; }
  sum = array<vec4f, 2>(vec4f(0.0), vec4f(0.0));
  for (var i = 0u; i < 64u; i++) { sum[0] += parts[i][0]; sum[1] += parts[i][1]; }
  total[0] = sum[0];
  total[1] = sum[1];
}

/** Where the pooling ends on both sides of a cell, along one axis: at 3σ. */
fn span(at: u32, count: u32) -> vec2i {
  let reach = i32(ceil(3.0 * display.places.w));
  return vec2i(max(i32(at) - reach, 0), min(i32(at) + reach, i32(count) - 1));
}

@compute @workgroup_size(8, 8)
fn placeRows(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= grid())) { return; }
  let ends = span(id.x, grid().x);
  var sum = vec3f(0.0);
  var weight = 0.0;
  for (var x = ends.x; x <= ends.y; x++) {
    let d = f32(x - i32(id.x)) / display.places.w;
    let w = exp(-0.5 * d * d);
    sum += w * cells[id.y * grid().x + u32(x)].xyz;
    weight += w;
  }
  rows[id.y * grid().x + id.x] = vec4f(sum / weight, 0.0);
}

@compute @workgroup_size(8, 8)
fn placeAsks(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= grid())) { return; }
  let ends = span(id.y, grid().y);
  var sum = vec3f(0.0);
  var weight = 0.0;
  for (var y = ends.x; y <= ends.y; y++) {
    let d = f32(y - i32(id.y)) / display.places.w;
    let w = exp(-0.5 * d * d);
    sum += w * rows[u32(y) * grid().x + id.x].xyz;
    weight += w;
  }
  sum /= weight;
  var asked = vec2f(0.0);
  if (sum.x > 0.0) {
    let m = eyeM();
    let whole = mesopicLuminance(adaptation[1], adaptation[2], m);
    let light = sum.yz / sum.x;
    let here = mesopicLuminance(light.x, light.y, m) / whole;
    var bright = here;
    let share = display.star.w;
    if (share < 1.0 && total[0].x > 0.0) {
      let all = total[0].yz / total[0].x;
      bright = exp(mix(log(max(mesopicLuminance(all.x, all.y, m) / whole, 1.0)), log(max(here, 1.0)), share));
    }
    let answer = clamp((sum.x / bright - FILLS.x) / (FILLS.y - FILLS.x), 0.0, 1.0);
    asked = light * (bright / here * answer / HEADROOM);
  }
  places[id.y * grid().x + id.x] = asked;
}
