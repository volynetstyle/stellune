// The white of every place of a magnified view (requires common.wgsl, eye.wgsl): the CAT02 gains that display.wgsl gives
// each pixel, of the same frame. One state cannot serve a warm disc and the blue sky behind it. After meter.wgsl, which leaves the light that
// each place of the retina adapts to, and adapt.wgsl, the state of the eye as a whole. At a place x:
//   gains(x) = 0.2 · own(x) + 0.2 · memory + 0.6 · around.
//   own:    of the retina there, adapted to its own light. It settles in 67 ms, less than a glance stays: at once here;
//   memory: the slow part, 19.6 s, over which the gaze wanders: one for the whole view, kept in adapt.wgsl;
//   around: from the surroundings of the naked eye, as far as they are still seen; without them it leaves the colour.
// What the rest of the view does to the look of x is not here. It was measured on a patch before a background, not on the
// background itself: applied to every place it turns a blue day sky grey at once. A surface takes it as a whole from what
// lies next to it, with little reach past 1° (Brenner et al. 2003, doi:10.1016/S0042-6989(03)00167-6): that takes the
// outlines of things, and how much a far darker surround counts, which is not measured.
struct White {
  cells: vec2u,
  source: vec2u, merged: u32,     // the grid of `adapting`, and how many of its cells lie along a cell
  mesopic: f32, coneHalf: vec2f,  // as in AdaptParams
};
@group(0) @binding(0) var<uniform> params: White;
@group(0) @binding(1) var<storage, read> state: array<f32, 48>;
@group(0) @binding(2) var<storage, read> adapting: array<vec4f>;      // XYZV that each cell adapts to (meterField)
@group(0) @binding(3) var whites: texture_storage_2d<rgba16float, write>;  // a texel per cell: its gains less 1, finer in half-float

@compute @workgroup_size(8, 8)
fn whitePlaces(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= params.cells)) { return; }
  let first = id.xy * params.merged;
  let end = min(first + params.merged, params.source);
  var light = vec4f(0.0);
  for (var y = first.y; y < end.y; y++) { for (var x = first.x; x < end.x; x++) { light += adapting[y * params.source.x + x]; } }
  light /= f32((end.x - first.x) * (end.y - first.y));
  let share = state[38];
  // The field in place of the surroundings, as the state of the whole eye (adapt.wgsl).
  let local = vec3f(state[42], state[43], state[44]) * share + light.xyz * (1.0 - share);
  let seen = exp(mix(log(max(light.yw, vec2f(1e-6))), log(vec2f(state[45], state[46])), share));
  let own = chromaticGains(local, seen.x, select(1.0, mes2(seen.x, seen.y), params.mesopic > 0.5), params.coneHalf);
  let around = mix(vec3f(1.0), vec3f(state[39], state[40], state[41]), share);
  let memory = vec3f(state[35], state[36], state[37]);
  textureStore(whites, id.xy, vec4f(AT_ONCE * around + FAST * own + SLOW * memory - 1.0, 0.0));
}
