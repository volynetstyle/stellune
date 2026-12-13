// The sky as seen from the observer, in direction space (requires common.wgsl, atmosphere.wgsl).
// u: azimuth from north toward east; v: elevation, row 0 at the zenith, e = sign(s)·s²·π/2 with s = 1 − 2v, so the
// rows crowd around the horizon where the sky changes fastest.
struct SkySources { sun: Source, moon: Source };
@group(1) @binding(0) var<uniform> sources: SkySources;
@group(1) @binding(1) var skyOut: texture_storage_2d<rgba32float, write>;
@group(1) @binding(2) var spectralOut: texture_storage_2d_array<rgba32float, write>;
@group(1) @binding(3) var<storage, read> tiles: array<u32>;

fn skyDirection(uv: vec2f) -> vec3f {
  let az = uv.x * 2.0 * PI;
  let s = 1.0 - 2.0 * uv.y;
  let e = sign(s) * s * s * 0.5 * PI;
  return vec3f(sin(az) * cos(e), cos(az) * cos(e), sin(e));
}

// Phase functions are constant along a ray. Each z-plane of a workgroup integrates one
// four-band texture layer, including the spectral attenuation of all preceding segments.
struct Light {
  direction: vec3f, radius: f32, irradiance: vec4f, phase: vec2f,
};

fn light(src: Source, dir: vec3f, layer: u32) -> Light {
  let c = dot(dir, src.direction);
  return Light(src.direction, src.angularRadius, bands4(src.irradiance, layer),
               vec2f(phaseRayleigh(c), phaseAerosol(c, atmo.aerosolG)));
}

fn inScatter(r: f32, up: vec3f, dir: vec3f, src: Light, rayleigh: vec4f, aerosol: vec4f, layer: u32) -> vec4f {
  if (src.irradiance.z <= 0.0) { return vec4f(0.0); }
  let mu = dot(up, src.direction);
  let multiple = multipleDensity(r, dot(up, dir), mu, dot(dir, src.direction), layer);
  let single = (rayleigh * src.phase.x + aerosol * src.phase.y) * beam4(r, mu, src.radius, layer);
  return src.irradiance * (single + (rayleigh + aerosol) * multiple);
}

struct Segment { radiance: vec4f, transmittance: vec4f, depth: vec4f };
/** One step of a ray: the medium is the segment's mean (meanMedium), the light that of its middle, pos. */
fn scatterSegment(pos: vec3f, dir: vec3f, dt: f32, m: Medium, sun: Light, moon: Light, layer: u32) -> Segment {
  let r = length(pos);
  let up = pos / r;
  let rayleigh = bands4(atmo.rayleigh, layer) * m.rayleigh;
  let haze = bands4(atmo.aerosol, layer) * m.aerosol;
  let aerosol = haze * atmo.aerosolAlbedo;
  let depth = (rayleigh + haze + bands4(atmo.ozone, layer) * m.ozone) * dt;
  let trans = exp(-depth);
  let direct = inScatter(r, up, dir, sun, rayleigh, aerosol, layer) + inScatter(r, up, dir, moon, rayleigh, aerosol, layer);
  let night = 0.5 * (rayleigh + aerosol) * bands4(atmo.nightDiffuse, layer);
  return Segment((direct + night) * (expIntegral4(depth, trans) * dt), trans, depth);
}

/** Irradiance of the ground by a source: its beam and the sky it lights. */
fn groundLight(r: f32, up: vec3f, src: Light, layer: u32) -> vec4f {
  let mu = dot(up, src.direction);
  return src.irradiance * (beam4(r, mu, src.radius, layer) * max(mu, 0.0) + groundDiffuse(mu, layer));
}

fn skyRadiance(dir: vec3f, steps: u32, layer: u32) -> vec4f {
  let origin = vec3f(0.0, 0.0, atmo.observerRadius);
  let seg = atmosphereSegment(origin, dir);
  let sun = light(sources.sun, dir, layer);
  let moon = light(sources.moon, dir, layer);
  var radiance = vec4f(0.0);
  var trans = vec4f(1.0);
  var prev = 0.0;
  var before = medium(atmo.observerRadius);
  for (var i = 0u; i < steps; i++) {
    let s = (f32(i) + 1.0) / f32(steps);
    let t = seg.x * s * s;
    let after = medium(length(origin + dir * t));
    let part = scatterSegment(origin + dir * (prev + 0.5 * (t - prev)), dir, t - prev, meanMedium(before, after), sun, moon, layer);
    radiance += trans * part.radiance;
    trans *= part.transmittance;
    prev = t;
    before = after;
  }
  if (seg.y > 0.5) {
    let pos = origin + dir * seg.x;
    let r = length(pos);
    let direct = groundLight(r, pos / r, sun, layer) + groundLight(r, pos / r, moon, layer);
    return radiance + trans * (direct * bands4(atmo.groundAlbedo, layer) / PI);
  }
  // Slant column of each emitting shell (van Rhijn). Almost all extinction lies below them.
  let impact2 = atmo.observerRadius * atmo.observerRadius * max(0.0, 1.0 - dir.z * dir.z);
  let lower = atmo.bottomRadius + 90.0;
  let upper = atmo.bottomRadius + 275.0;
  let glow = bands4(atmo.lowerAirglow, layer) * inverseSqrt(1.0 - impact2 / (lower * lower))
           + bands4(atmo.upperAirglow, layer) * inverseSqrt(1.0 - impact2 / (upper * upper));
  return radiance + trans * glow;
}

// Every tile is 8×8, including the bands built across frames. Only layer zero writes
// the joined XYZV. Read all four contributions before the next distance slice reuses them.
var<workgroup> tile: array<vec4f, 256>;
fn joinBands(l: vec4f, index: u32) -> vec4f {
  tile[index] = l;
  workgroupBarrier();
  var result = vec4f(0.0);
  if (index < 64u) {
    result = toXYZV(S16(tile[index], tile[index + 64u], tile[index + 128u], tile[index + 192u]), atmo);
  }
  workgroupBarrier();
  return result;
}

@compute @workgroup_size(8, 8, 4)
fn skyMap(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_id) id: vec3u,
          @builtin(local_invocation_index) index: u32) {
  let tileId = tiles[group.x];
  let meter = tileId >= 2048u;
  var p = vec2u(tileId % 64u, tileId / 64u) * 8u + id.xy;
  // Exact texels read by adapt.wgsl on a 512 × 256 map. Only the meter
  // groups write these, even where they overlap a visible tile.
  if (meter) {
    let i = (tileId - 2048u) * 64u + index % 64u;
    p = vec2u((i % 64u) * 8u + 4u, (i / 64u) * 4u + 2u);
  }
  let uv = (vec2f(p) + 0.5) / vec2f(textureDimensions(skyOut));
  let xyzv = joinBands(skyRadiance(skyDirection(uv), 32u, id.z), index);
  let sampled = p.y < 128u && p.x % 8u == 4u && p.y % 4u == 2u;
  if (id.z == 0u && (meter || !sampled)) { textureStore(skyOut, p, xyzv); }
}

@compute @workgroup_size(8, 8, 4)
fn spectralSky(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy) + 0.5) / vec2f(textureDimensions(spectralOut));
  textureStore(spectralOut, id.xy, id.z, skyRadiance(skyDirection(uv), 24u, id.z));
}
