// What the eye looking at the field of view adapts to (requires common.wgsl). Three passes over the last frame, in
// retinal space: after seeing, after the zoom, with no knowledge of what is drawn.
//   cells: the mean log luminance of each cell, half a pooling radius wide;
//   rows:  their Gaussian along the rows;
//   field: the same along the columns, which gives the adaptation luminance at each place the eye may look at, Vangorp et al. (2015), doi:10.1145/2816795.2818086,
//          table 2, model 7: La = exp(g ∗ log L), g a Gaussian of σ = 0.131° on the retina. Fitted to thresholds on
//          0.1–5000 cd/m²; outside them, as at night, it is an extrapolation.
// The measured model holds for one point of fixation. The state of the eye over the whole field is the mean of La with
// the eye on each place in proportion to the light there, Σ La² / Σ La: the model's one assumption. A point of light
// leaves the eye to the sky around it. A disc takes it over as soon as it fills the pooling area, at every zoom alike.
struct Meter {
  cells: vec2u, cell: f32, sigma: f32,  // the grid, the side of a cell in target pixels, σ left to the Gaussian, in cells
  radiance: f32,                        // the unit of the last frame's points target, with state[0] (common.wgsl pointsScale)
};
@group(0) @binding(0) var<uniform> meter: Meter;
@group(0) @binding(1) var sceneFrame: texture_2d<f32>;   // the cached scene, XYZV × state[13]
@group(0) @binding(2) var pointsFrame: texture_2d<f32>;  // last frame's stars and planets, XYZV × state[0] × pointsScale
@group(0) @binding(3) var<storage, read> state: array<f32, 32>;
@group(0) @binding(4) var<storage, read_write> logs: array<vec2f>;  // ln of photopic and scotopic luminance, per cell
@group(0) @binding(5) var<storage, read_write> sums: array<vec4f>;  // Σ La² and Σ La, photopic then scotopic, per workgroup
@group(0) @binding(6) var<storage, read_write> rows: array<vec2f>;  // logs after the Gaussian along the rows

/** Samples along a cell. A cell is about three CSS pixels wide. */
const SAMPLES: i32 = 4;
const DARKEST: f32 = 1e-6;

@compute @workgroup_size(8, 8)
fn meterCells(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= meter.cells)) { return; }
  let last = vec2f(textureDimensions(sceneFrame)) - 1.0;
  let sceneUnit = 1.0 / max(state[13], 1e-30);
  let pointsUnit = 1.0 / max(state[0] * pointsScale(state[0], meter.radiance), 1e-30);
  var sum = vec2f(0.0);
  for (var i = 0; i < SAMPLES * SAMPLES; i++) {
    let at = (vec2f(id.xy) + (vec2f(vec2i(i % SAMPLES, i / SAMPLES)) + 0.5) / f32(SAMPLES)) * meter.cell;
    let p = vec2i(min(at, last));
    let light = textureLoad(sceneFrame, p, 0).yw * sceneUnit + textureLoad(pointsFrame, p, 0).yw * pointsUnit;
    sum += log(max(light, vec2f(DARKEST)));
  }
  logs[id.y * meter.cells.x + id.x] = sum / f32(SAMPLES * SAMPLES);
}

/** Where the Gaussian around a cell ends on both sides, along one axis. */
fn span(at: u32, cells: u32) -> vec2i {
  let reach = i32(ceil(3.0 * meter.sigma));
  return vec2i(max(i32(at) - reach, 0), min(i32(at) + reach, i32(cells) - 1));
}
fn gaussian(d: i32) -> f32 { return exp(-0.5 * f32(d * d) / (meter.sigma * meter.sigma)); }

@compute @workgroup_size(8, 8)
fn meterRows(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= meter.cells)) { return; }
  let ends = span(id.x, meter.cells.x);
  var sum = vec2f(0.0);
  var weight = 0.0;
  for (var x = ends.x; x <= ends.y; x++) {
    let w = gaussian(x - i32(id.x));
    sum += w * logs[id.y * meter.cells.x + u32(x)];
    weight += w;
  }
  rows[id.y * meter.cells.x + id.x] = sum / weight;
}

var<workgroup> squares: array<vec4f, 64>;

@compute @workgroup_size(8, 8)
fn meterField(@builtin(workgroup_id) group: vec3u, @builtin(num_workgroups) groups: vec3u,
              @builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  var mine = vec4f(0.0);
  if (all(id.xy < meter.cells)) {
    let ends = span(id.y, meter.cells.y);
    var sum = vec2f(0.0);
    var weight = 0.0;
    for (var y = ends.x; y <= ends.y; y++) {
      let w = gaussian(y - i32(id.y));
      sum += w * rows[u32(y) * meter.cells.x + id.x];
      weight += w;
    }
    let local = exp(sum / weight);
    mine = vec4f(local * local, local).xzyw;
  }
  squares[lane] = mine;
  workgroupBarrier();
  if (lane != 0u) { return; }
  var total = vec4f(0.0);
  for (var i = 0u; i < 64u; i++) { total += squares[i]; }
  sums[group.y * groups.x + group.x] = total;
}
