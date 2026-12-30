// The skies of a place, each lit by the Sun at one height (requires common.wgsl, atmosphere.wgsl). The observer stands
// still and the air is alike all around, so that the sky of one source depends on three angles only: the elevation of the
// view, its azimuth from the source, and the height of the source. A slice is the sky for one such height (src/render/
// skyTable.ts): the logarithms of X, Y, Z and V′ for the Sun at 1 AU, by the rows of the sky map and by COLUMNS azimuths
// from the source to opposite it. What a view meets on its way depends on the view alone and is there for the whole place (src/physics/
// sight.ts).
//
// The aerosol's light scattered once keeps out its phase function, which is by far the sharpest thing in the sky and is
// known exactly for every direction (skymap.wgsl).
const SIGHT_STEPS = 64u;
const COLUMNS = 33u;
/** The light that sixteen bits hold: so many octaves from 2^KEPT_LEAST cd/m² on, which end above all light of a day. As in
 *  skymap.wgsl. */
const KEPT_LEAST = -28.0;
const KEPT_OCTAVES = 48.0;
/** A piece of a slice to be made: the first texel of the slice in `slices`, its own first in the slice, and the source's
 *  height. */
struct Piece { slice: u32, first: u32, sine: f32, cosine: f32 };
@group(1) @binding(0) var<storage, read> sight: array<vec4f>;
@group(1) @binding(1) var<storage, read> pieces: array<Piece>;
@group(1) @binding(2) var<storage, read_write> slices: array<vec4u>; // as kept() has it: the smooth light, then the haze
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

/**
 * In twilight the light falls tenfold while the Sun sinks by 2.4°, and a cubic through four slices follows its fourth root
 * twice as far as itself. So the slices are mixed as roots (skymap.wgsl). A root in half floats would make up to 0.2 % of
 * the light; the logarithm is as near to all light, within 0.025 %.
 */
fn kept(light: vec4f) -> vec2u {
  let place = (log2(max(light, vec4f(1e-30))) - KEPT_LEAST) / KEPT_OCTAVES;
  return vec2u(pack2x16unorm(place.xy), pack2x16unorm(place.zw));
}

@compute @workgroup_size(64)
fn fillSlice(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
  let piece = pieces[group.y];
  let texel = piece.first + group.x * 64u + i;
  let phi = PI * f32(texel % COLUMNS) / f32(COLUMNS - 1u);
  let source = vec3f(piece.cosine * cos(phi), piece.cosine * sin(phi), piece.sine);
  var smoothly = vec4f(0.0);
  var haze = vec4f(0.0);
  for (var layer = 0u; layer < 4u; layer++) {
    let light = scattered(texel / COLUMNS, source, layer);
    smoothly += sunlit[layer] * light.smoothly;
    haze += sunlit[layer] * light.haze;
  }
  slices[piece.slice + texel] = vec4u(kept(smoothly), kept(haze));
}
