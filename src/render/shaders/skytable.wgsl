// The skies of a place, each lit by the Sun at one height (requires common.wgsl, atmosphere.wgsl). The observer stands
// still and the air is alike all around, so that the sky of one source depends on three angles only: the elevation of the
// view, its azimuth from the source, and the height of the source. A slice is the sky for one such height (src/render/
// skyTable.ts): X, Y, Z and V′ for the Sun at 1 AU, by the rows of the sky map and by COLUMNS azimuths from the source to
// opposite it. What a view meets on its way depends on the view alone and is there for the whole place (src/physics/
// sight.ts).
//
// The aerosol's light scattered once keeps out its phase function, which is by far the sharpest thing in the sky and is
// known exactly for every direction (skymap.wgsl).
const SIGHT_STEPS = 64u;
const COLUMNS = 33u;
const PART_ROWS = 64u;
/** A quarter of a slice to be made: its first texel in `slices`, its first row, the source's height, and by what its
 *  light is multiplied, for the reach of half floats. */
struct Part { first: u32, row: u32, sine: f32, cosine: f32, scale: f32, _pad0: f32, _pad1: f32, _pad2: f32 };
@group(1) @binding(0) var<storage, read> sight: array<vec4f>;
@group(1) @binding(1) var<storage, read> parts: array<Part>;
@group(1) @binding(2) var<storage, read_write> slices: array<vec4u>; // half floats: the smooth light, then the haze
@group(1) @binding(3) var<uniform> sunlit: array<mat4x4f, 4>;        // per layer, by columns: XYZV of each band (relight.ts)

/** sunlight4 by the height over the ground sphere, which near the ground says more in f32 than the radius. */
fn sunlightAt(height: f32, mu: f32, layer: u32) -> vec4f {
  let rho = sqrt(max(height * (2.0 * atmo.bottomRadius + height), 0.0));
  return sunlightRow(atmo.bottomRadius + height, rho, mu, rho / toHorizon(atmo.topRadius) * (SUNLIGHT_SIZE.y - 1.0), layer);
}

/** `smoothly`: all light but the aerosol's scattered once; `haze`: that, over its phase function. */
struct Scattered { smoothly: vec4f, haze: vec4f };
/**
 * What comes along a row of the sky map, in four bands, from a source of unit irradiance. `source`: its true direction,
 * x along the azimuth of the view and z up.
 */
fn scattered(row: u32, source: vec3f, layer: u32) -> Scattered {
  let kr = bands4(atmo.rayleigh, layer);
  let ka = bands4(atmo.aerosol, layer);
  let ko = bands4(atmo.ozone, layer);
  let first = row * (2u * SIGHT_STEPS + 2u);
  var out = Scattered(vec4f(0.0), vec4f(0.0));
  var left = vec4f(1.0);
  for (var i = 0u; i < SIGHT_STEPS; i++) {
    let at = sight[first + 2u * i];
    let met = sight[first + 2u * i + 1u];
    let rayleigh = kr * met.x;
    let haze = ka * met.y;
    let aerosol = haze * atmo.aerosolAlbedo;
    let depth = rayleigh + haze + ko * met.z;
    let trans = exp(-depth);
    let share = left * expIntegral4(depth, trans);
    left *= trans;
    // The vertical there is (sin a, cos a), and the ray leans from it by the angle whose cosine is at.y.
    let mu = dot(at.zw, source.xz);
    let across = sqrt(max(1.0 - at.y * at.y, 0.0));
    let nu = dot(vec2f(at.y * at.z + across * at.w, at.y * at.w - across * at.z), source.xz);
    let lit = sunlightAt(at.x, mu, layer);
    let again = multipleDensity(atmo.bottomRadius + at.x, at.y, mu, nu, layer);
    out.smoothly += share * (rayleigh * phaseRayleigh(nu) * lit + (rayleigh + aerosol) * again);
    out.haze += share * aerosol * lit;
  }
  let end = sight[first + 2u * SIGHT_STEPS];
  if (end.x > 0.5) {
    let mu = dot(end.yz, source.xz);
    let ground = sunlightAt(0.0, mu, layer) * max(mu, 0.0) + groundDiffuse(mu, layer);
    out.smoothly += left * bands4(atmo.groundAlbedo, layer) * ground / PI;
  }
  return out;
}

@compute @workgroup_size(64)
fn fillSlice(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
  let part = parts[group.y];
  let texel = group.x * 64u + i;
  let phi = PI * f32(texel % COLUMNS) / f32(COLUMNS - 1u);
  let source = vec3f(part.cosine * cos(phi), part.cosine * sin(phi), part.sine);
  var smoothly = vec4f(0.0);
  var haze = vec4f(0.0);
  for (var layer = 0u; layer < 4u; layer++) {
    let light = scattered(part.row + texel / COLUMNS, source, layer);
    smoothly += sunlit[layer] * light.smoothly;
    haze += sunlit[layer] * light.haze;
  }
  smoothly = min(smoothly * part.scale, vec4f(65504.0));
  haze = min(haze * part.scale, vec4f(65504.0));
  slices[part.first + texel] = vec4u(pack2x16float(smoothly.xy), pack2x16float(smoothly.zw),
                                     pack2x16float(haze.xy), pack2x16float(haze.zw));
}
