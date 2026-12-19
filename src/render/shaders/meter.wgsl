// What the eye looking at the field of view adapts to (requires common.wgsl). Passes over the frame just drawn, in retinal
// space: after seeing, after the zoom, with no knowledge of what is drawn. The white of its places (white.wgsl) is for this
// very frame; the state of the whole eye (adapt.wgsl), which sets the exposure the frame is drawn with, reads the sums in
// the next one.
//   light:   the mean light of each cell of the retina, XYZV, and of the two coarser grids;
//   optics:  the scatter of the eye's own optics (rows, columns, retina), a sum of Gaussians, the wide ones on the
//            coarse grids. It puts light on the dark sky beside a bright disc, which the retina then adapts to;
//   pooling: La = exp(g ∗ log L), g a Gaussian on the retina (pool, field).
// Both steps are the model of Vangorp et al. (2015), doi:10.1145/2816795.2818086, in the form of table 2, model 7, with
// the optics and the width its authors run together in HDR-VDP-3 (github.com/gfxdisp/hdrvdp, hdrvdp_local_adapt.m and
// hdrvdp_mtf.m). They apply it to every receptor alike (section 8), here to X, Y, Z and V′. Fitted to thresholds on
// 0.1–5000 cd/m²; outside them, as at night, it is an extrapolation.
// The measured model holds for one point of fixation. The state of the eye over the whole field is the mean of La with
// the eye on each place in proportion to the light there, Σ La² / Σ La: the model's one assumption. A point of light
// leaves the eye to the sky around it. A disc takes it over as soon as it fills the pooling area, at every zoom alike.
// All but the first run twice: for the luminance, on a fine grid, and on a coarser one with the Moon in it for the colour
// that each place adapts to, which they leave in `logs`. Its cells are whole cells of the fine grid (merge), so that the
// frame is read once.
struct Meter {
  cells: vec2u, cell: u32,  // the finest grid, the side of its cells in target pixels
  radiance: f32,            // the unit of the points target, with state[0] (common.wgsl pointsScale)
  degrees: f32,             // the side of a cell on the retina
  pooling: f32,             // σ of the pooling, degrees
  lunar: f32,               // 1 when the Moon's disc is in the frame and counts
  start: u32,               // where the sums begin
  light: u32,               // where the grids begin in `light`
  merged: u32, fine: vec2u, // cells of the fine grid along a cell of this one, and the fine grid, which begins at 0
  drawn: u32,               // 1 when the scene and the Moon have been drawn in this frame: `kept` is made again
};
@group(0) @binding(0) var<uniform> meter: Meter;
@group(0) @binding(1) var sceneFrame: texture_2d<f32>;   // the cached scene, XYZV × state[13]
@group(0) @binding(2) var pointsFrame: texture_2d<f32>;  // the stars and planets, XYZV × state[0] × pointsScale
@group(0) @binding(3) var<storage, read> state: array<f32, 48>;
@group(0) @binding(4) var<storage, read_write> light: array<vec4f>;  // the grids one after another (gridStart), from meter.light on
@group(0) @binding(5) var<storage, read_write> sums: array<vec4f>;   // two per workgroup, see meterField
@group(0) @binding(6) var<storage, read_write> rows: array<vec4f>;   // two Gaussians per cell of every grid
@group(0) @binding(7) var<storage, read_write> logs: array<vec4f>;   // ln of the light on the retina, the finest grid; then La, XYZV
@group(0) @binding(8) var lunarFrame: texture_2d<f32>;   // the Moon's disc, absolute XYZV
@group(0) @binding(9) var between: sampler;
/** The scene's sum in each cell of the fine grid, cd/m², then from MOON_KEPT on the Moon's in each cell of the coarser one. */
@group(0) @binding(10) var<storage, read_write> kept: array<vec4f>;

const GRIDS: u32 = 3;
const MOON_KEPT: u32 = 262144;  // METER_CELLS in src/render/display.ts
const STEP: u32 = 4;  // cells of one grid along a cell of the next one
const DARKEST: f32 = 1e-6;
/**
 * The scatter of the eye: the part 0.5724 e^{−0.37 ρ} of the HDR-VDP optical transfer function (ρ in cycles per degree),
 * whose kernel (r² + 0.0589²)^{−3/2} is written as Gaussians of σ degrees and weight, two per grid: within 8 % from 0.6′ to 3°.
 * Of the rest, e^{−0.028 ρ} is narrower than a cell and 0.3 % goes tens of degrees away: both stay where they are.
 */
const SCATTER = array<vec4f, 3>(  // σ, σ, weight, weight
  vec4f(0.035, 0.084, 0.1537, 0.2228), vec4f(0.2016, 0.48384, 0.1107, 0.0488), vec4f(1.161216, 2.7869184, 0.0192, 0.0104));
const FOCUSED: f32 = 1.0 - (0.1537 + 0.2228 + 0.1107 + 0.0488 + 0.0192 + 0.0104);

fn gridScale(grid: u32) -> u32 { return 1u << (2u * grid); }
fn gridCells(grid: u32) -> vec2u { return (meter.cells + gridScale(grid) - 1u) / gridScale(grid); }
fn gridStart(grid: u32) -> u32 {
  var start = 0u;
  for (var g = 0u; g < grid; g++) { let c = gridCells(g); start += c.x * c.y; }
  return start;
}

/** The sum over the pixels from `first` up to `end`. At the corner that four pixels share, a linear sample is their mean. */
fn pixelSum(frame: texture_2d<f32>, first: vec2u, end: vec2u) -> vec4f {
  let size = vec2f(textureDimensions(frame));
  var sum = vec4f(0.0);
  for (var y = first.y; y < end.y; y += 2u) { for (var x = first.x; x < end.x; x += 2u) {
    let corner = vec2u(x, y);
    let pixels = min(end - corner, vec2u(2u));
    sum += f32(pixels.x * pixels.y) * textureSampleLevel(frame, between, (vec2f(corner) + 0.5 * vec2f(pixels)) / size, 0.0);
  } }
  return sum;
}

@compute @workgroup_size(8, 8)
fn meterLight(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= meter.cells)) { return; }
  let first = id.xy * meter.cell;
  let end = min(first + meter.cell, textureDimensions(sceneFrame));
  let pointsUnit = 1.0 / max(state[0] * pointsScale(state[0], meter.radiance), 1e-30);
  // The points change in every frame, the scene only when it is drawn again, and state[13] with it.
  let at = id.y * meter.cells.x + id.x;
  if (meter.drawn != 0u) { kept[at] = pixelSum(sceneFrame, first, end) * (1.0 / max(state[13], 1e-30)); }
  let sum = kept[at] + pixelSum(pointsFrame, first, end) * pointsUnit;
  let size = end - first;
  light[meter.light + at] = max(sum / f32(size.x * size.y), vec4f(0.0));
}

/** The finest grid of the coarser run, from the light that the fine one has just read, and the Moon. */
@compute @workgroup_size(8, 8)
fn meterMerge(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= meter.cells)) { return; }
  let size = textureDimensions(sceneFrame);
  let side = meter.cell / meter.merged;
  let first = id.xy * meter.merged;
  let end = min(first + meter.merged, meter.fine);
  var sum = vec4f(0.0);
  for (var y = first.y; y < end.y; y++) { for (var x = first.x; x < end.x; x++) {
    // The frame may cut the last cells of a line.
    let pixels = min(vec2u(x, y) * side + side, size) - vec2u(x, y) * side;
    sum += light[y * meter.fine.x + x] * f32(pixels.x * pixels.y);
  } }
  let corner = id.xy * meter.cell;
  let far = min(corner + meter.cell, size);
  let at = id.y * meter.cells.x + id.x;
  if (meter.lunar > 0.5) {
    if (meter.drawn != 0u) { kept[MOON_KEPT + at] = max(pixelSum(lunarFrame, corner, far), vec4f(0.0)); }
    sum += kept[MOON_KEPT + at];
  }
  let pixels = far - corner;
  light[meter.light + at] = sum / f32(pixels.x * pixels.y);
}

@compute @workgroup_size(8, 8)
fn meterCoarse(@builtin(global_invocation_id) id: vec3u) {
  let grid = id.z + 1u;
  let cells = gridCells(grid);
  if (any(id.xy >= cells)) { return; }
  let first = id.xy * gridScale(grid);
  let end = min(first + gridScale(grid), meter.cells);
  var sum = vec4f(0.0);
  for (var y = first.y; y < end.y; y++) { for (var x = first.x; x < end.x; x++) { sum += light[meter.light + y * meter.cells.x + x]; } }
  let size = end - first;
  light[meter.light + gridStart(grid) + id.y * cells.x + id.x] = sum / f32(size.x * size.y);
}

/** −1/(2σ²) in cells, of what is left of a Gaussian of σ degrees to a grid that has already averaged over its cells. */
fn falloff(sigma: vec2f, grid: u32) -> vec2f {
  // A cell has a variance of 1/12, the interpolation from a coarse grid 1/6.
  let done = select(1.0 / 12.0, 0.25, grid > 0u);
  let s = sigma / (meter.degrees * f32(gridScale(grid)));
  return -0.5 / max(s * s - done, vec2f(0.03));
}
/** Where a Gaussian around a cell ends on both sides, along one axis: at 3σ. */
fn span(at: u32, cells: u32, k: f32) -> vec2i {
  let reach = i32(ceil(3.0 * sqrt(-0.5 / k)));
  return vec2i(max(i32(at) - reach, 0), min(i32(at) + reach, i32(cells) - 1));
}

@compute @workgroup_size(8, 8)
fn opticsRows(@builtin(global_invocation_id) id: vec3u) {
  let cells = gridCells(id.z);
  if (any(id.xy >= cells)) { return; }
  let k = falloff(SCATTER[id.z].xy, id.z);
  let line = gridStart(id.z) + id.y * cells.x;
  for (var i = 0u; i < 2u; i++) {
    let ends = span(id.x, cells.x, k[i]);
    var sum = vec4f(0.0);
    var weight = 0.0;
    for (var x = ends.x; x <= ends.y; x++) {
      let d = f32(x - i32(id.x));
      let w = exp(k[i] * d * d);
      sum += w * light[meter.light + line + u32(x)];
      weight += w;
    }
    rows[2u * (line + id.x) + i] = sum / weight;
  }
}

/** The scattered light that a grid carries, at one of its cells. */
fn scattered(at: vec2u, grid: u32) -> vec4f {
  let cells = gridCells(grid);
  let k = falloff(SCATTER[grid].xy, grid);
  let start = gridStart(grid) + at.x;
  var total = vec4f(0.0);
  for (var i = 0u; i < 2u; i++) {
    let ends = span(at.y, cells.y, k[i]);
    var sum = vec4f(0.0);
    var weight = 0.0;
    for (var y = ends.x; y <= ends.y; y++) {
      let d = f32(y - i32(at.y));
      let w = exp(k[i] * d * d);
      sum += w * rows[2u * (start + u32(y) * cells.x) + i];
      weight += w;
    }
    total += SCATTER[grid][2u + i] * sum / weight;
  }
  return total;
}

@compute @workgroup_size(8, 8)
fn opticsColumns(@builtin(global_invocation_id) id: vec3u) {
  let grid = id.z + 1u;
  let cells = gridCells(grid);
  if (any(id.xy >= cells)) { return; }
  light[meter.light + gridStart(grid) + id.y * cells.x + id.x] = scattered(id.xy, grid);
}

/** A coarse grid between its cells, bilinear, at a cell of the finest one. */
fn interpolated(at: vec2u, grid: u32) -> vec4f {
  let cells = gridCells(grid);
  let start = meter.light + gridStart(grid);
  let p = clamp((vec2f(at) + 0.5) / f32(gridScale(grid)) - 0.5, vec2f(0.0), vec2f(cells - 1u));
  let a = vec2u(p);
  let b = min(a + 1u, cells - 1u);
  let t = p - vec2f(a);
  return mix(mix(light[start + a.y * cells.x + a.x], light[start + a.y * cells.x + b.x], t.x),
             mix(light[start + b.y * cells.x + a.x], light[start + b.y * cells.x + b.x], t.x), t.y);
}

@compute @workgroup_size(8, 8)
fn retina(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= meter.cells)) { return; }
  let at = id.y * meter.cells.x + id.x;
  let here = FOCUSED * light[meter.light + at] + scattered(id.xy, 0u) + interpolated(id.xy, 1u) + interpolated(id.xy, 2u);
  logs[at] = log(max(here, vec4f(DARKEST)));
}

/** The pooling along the rows, into the place of the finest grid's light, which has been used up. */
@compute @workgroup_size(8, 8)
fn pool(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= meter.cells)) { return; }
  let k = falloff(vec2f(meter.pooling), 0u).x;
  let ends = span(id.x, meter.cells.x, k);
  var sum = vec4f(0.0);
  var weight = 0.0;
  for (var x = ends.x; x <= ends.y; x++) {
    let d = f32(x - i32(id.x));
    let w = exp(k * d * d);
    sum += w * logs[id.y * meter.cells.x + u32(x)];
    weight += w;
  }
  light[meter.light + id.y * meter.cells.x + id.x] = sum / weight;
}

var<workgroup> parts: array<array<vec4f, 2>, 64>;

/** Σ La · (X, Y, Z)a and Σ La, the eye resting in proportion to the photopic light; then Σ Va², Σ Va for the rods. */
@compute @workgroup_size(8, 8)
fn meterField(@builtin(workgroup_id) group: vec3u, @builtin(num_workgroups) groups: vec3u,
              @builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  var mine = array<vec4f, 2>(vec4f(0.0), vec4f(0.0));
  if (all(id.xy < meter.cells)) {
    let k = falloff(vec2f(meter.pooling), 0u).x;
    let ends = span(id.y, meter.cells.y, k);
    var sum = vec4f(0.0);
    var weight = 0.0;
    for (var y = ends.x; y <= ends.y; y++) {
      let d = f32(y - i32(id.y));
      let w = exp(k * d * d);
      sum += w * light[meter.light + u32(y) * meter.cells.x + id.x];
      weight += w;
    }
    let local = exp(sum / weight);
    logs[id.y * meter.cells.x + id.x] = local;
    mine = array<vec4f, 2>(vec4f(local.y * local.xyz, local.y), vec4f(local.w * local.w, local.w, 0.0, 0.0));
  }
  parts[lane] = mine;
  workgroupBarrier();
  if (lane != 0u) { return; }
  var total = array<vec4f, 2>(vec4f(0.0), vec4f(0.0));
  for (var i = 0u; i < 64u; i++) { total[0] += parts[i][0]; total[1] += parts[i][1]; }
  let at = meter.start + 2u * (group.y * groups.x + group.x);
  sums[at] = total[0];
  sums[at + 1u] = total[1];
}
