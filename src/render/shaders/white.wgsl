// The white of every place of a magnified view (requires common.wgsl, eye.wgsl): the CAT02 gains that display.wgsl gives
// each pixel. One state cannot serve a warm disc and the blue sky behind it. After meter.wgsl, which leaves the light that
// each place of the retina adapts to, and adapt.wgsl, the state of the eye as a whole. At a place x:
//   gains(x) = 0.6 · surround(x) + 0.2 · own(x) + 0.2 · memory.
//   own:      the gains of the retina there, adapted to its own light. It settles in 67 ms, less than a glance stays:
//   memory:   the slow part, 19.6 s, over which the gaze wanders: one for the whole view, kept in adapt.wgsl;
//   surround: what the rest of the view does to the look of x, at once. A surface takes it as a whole from what lies next
//             to it, with little reach past 1° (Brenner et al. 2003, doi:10.1016/S0042-6989(03)00167-6, a target of 5°): a
//             reach of our own would paint a gradient on a disc that nobody has measured. A body on an even sky has the
//             same light next to it and in the whole field, so the mean over the field stands for it.
// Surfaces in one light differ up to 30-fold in luminance, from 3 % to 90 % of it reflected. A place counts in full down to
// that ratio to x and in proportion below it: black space around a planet takes nothing from its colour, and the bright and
// the dark ground of the Moon keep one white. The weight is an assumption. Contrast of colour is strongest between places
// of one luminance (Kirschmann's third law), but no measurement here spans the ratios of an eyepiece.
struct White {
  cells: vec2u,
  mesopic: f32, coneHalf: vec2f,  // as in AdaptParams
};
@group(0) @binding(0) var<uniform> params: White;
@group(0) @binding(1) var<storage, read> state: array<f32, 48>;
@group(0) @binding(2) var<storage, read> adapting: array<vec4f>;          // XYZV that each cell adapts to (meterField)
@group(0) @binding(3) var<storage, read_write> whites: array<vec4f>;      // the grid (written on the CPU), then the cells' gains
@group(0) @binding(4) var<storage, read_write> counts: array<atomic<i32>>; // Σ (own − 1) of the places of each luminance
@group(0) @binding(5) var<storage, read_write> surrounds: array<vec4f>;   // what counts in full from each luminance on

/** Steps of luminance in ln cd/m², from 1e-6 to 1e6. */
const LEVELS: u32 = 1024;
const LOWEST: f32 = -13.8155106;
const LEVEL: f32 = 27.6310211 / 1023.0;
/** How much dimmer than x a place still counts in full. */
const SURFACES: f32 = 30.0;
/** Fixed point of the sums: 65536 cells of at most 4 each stay within an i32. */
const UNIT: f32 = 4096.0;

/** A luminance between two levels: the lower one and the share of the upper. */
fn level(luminance: f32) -> vec2f {
  let at = clamp((log(max(luminance, 1e-6)) - LOWEST) / LEVEL, 0.0, f32(LEVELS - 1u));
  let low = min(floor(at), f32(LEVELS - 2u));
  return vec2f(low, at - low);
}

@compute @workgroup_size(8, 8)
fn places(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= params.cells)) { return; }
  let at = id.y * params.cells.x + id.x;
  let light = adapting[at];
  let share = state[38];
  // The field in place of the surroundings, as the state of the whole eye (adapt.wgsl).
  let local = vec3f(state[42], state[43], state[44]) * share + light.xyz * (1.0 - share);
  let seen = exp(mix(log(max(light.yw, vec2f(1e-6))), log(vec2f(state[45], state[46])), share));
  let own = chromaticGains(local, seen.x, select(1.0, mes2(seen.x, seen.y), params.mesopic > 0.5), params.coneHalf);
  whites[1u + at] = vec4f(own, light.y);
  let bin = level(light.y);
  let sum = clamp(own - 1.0, vec3f(-1.0), vec3f(4.0)) * UNIT;
  for (var c = 0u; c < 3u; c++) {
    let low = i32(round(sum[c] * (1.0 - bin.y)));
    atomicAdd(&counts[4u * u32(bin.x) + c], low);
    atomicAdd(&counts[4u * (u32(bin.x) + 1u) + c], i32(round(sum[c])) - low);
  }
}

fn countedAt(k: u32) -> vec3f {
  return vec3f(f32(atomicLoad(&counts[4u * k])), f32(atomicLoad(&counts[4u * k + 1u])), f32(atomicLoad(&counts[4u * k + 2u])));
}
/** 1 + the mean of (own − 1) · min(1, L / K) over the places, for every level K: those from it on, then those below it. */
@compute @workgroup_size(1)
fn surround() {
  let cells = UNIT * f32(params.cells.x * params.cells.y);
  var brighter = vec3f(0.0);
  for (var k = LEVELS; k > 0u; k--) {
    brighter += countedAt(k - 1u);
    surrounds[k - 1u] = vec4f(1.0 + brighter / cells, 0.0);
  }
  let step = exp(-LEVEL);
  var dimmer = vec3f(0.0);
  for (var k = 0u; k < LEVELS; k++) {
    surrounds[k] += vec4f(dimmer / cells, 0.0);
    dimmer = (dimmer + countedAt(k)) * step;
  }
}

@compute @workgroup_size(8, 8)
fn whole(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= params.cells)) { return; }
  let at = 1u + id.y * params.cells.x + id.x;
  let own = whites[at];
  let bin = level(own.w / SURFACES);
  let field = mix(surrounds[u32(bin.x)].xyz, surrounds[u32(bin.x) + 1u].xyz, bin.y);
  let around = mix(field, vec3f(state[39], state[40], state[41]), state[38]);
  whites[at] = vec4f(AT_ONCE * around + FAST * own.xyz + SLOW * vec3f(state[35], state[36], state[37]), own.w);
}
