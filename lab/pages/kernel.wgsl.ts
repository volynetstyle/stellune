// Other programs for a quarter of a slice: what all four band layers share is computed once, and what the air takes of the
// light along a line of sight comes from a list of the place (group 2). Appended to common, atmosphere and skytable.
export const SHARED = (pairs: boolean) => `
@group(2) @binding(0) var<storage, read> taken: array<vec4f>; // per row and step the share of each layer; then what is left
${pairs ? '@group(2) @binding(1) var<storage, read> heights: array<vec4f>;' : ''}
struct Beam { uv: vec2f, on: bool };
fn beamAt(r: f32, rho: f32, mu: f32, row: f32) -> Beam {
  let bottom = atmo.bottomRadius;
  let dip = vec2f(atmo.sunlightDip, sqrt(1.0 - atmo.sunlightDip * atmo.sunlightDip));
  let edge = vec2f(-rho * dip.y - bottom * dip.x, bottom * dip.y - rho * dip.x) / r;
  let across = sqrt(max(1.0 - mu * mu, 0.0));
  let above = mu * edge.y - across * edge.x;
  let x = (1.0 + SUNLIGHT_CROWD / SUNLIGHT_SPAN) * above / (above + SUNLIGHT_CROWD * (1.0 + mu * edge.x + across * edge.y));
  return Beam(vec2f(texFromUnit(x, SUNLIGHT_SIZE.x), (0.5 + row) / (SUNLIGHT_SIZE.y + 1.0)), above > 0.0);
}
struct Many { a: f32, b: f32, v: f32, up: f32, f: f32 };
fn manyAt(v: f32, up: f32, mu: f32, muS: f32, nu: f32) -> Many {
  let across = sqrt(max((1.0 - mu * mu) * (1.0 - muS * muS), 1e-12));
  let x = acos(clamp((nu - mu * muS) / across, -1.0, 1.0)) / PI * f32(DENSITY_PHI - 1u);
  let i = min(floor(x), f32(DENSITY_PHI - 2u));
  let u = texFromUnit(muSUnit(muS), f32(DENSITY_MUS));
  return Many((i + u) / f32(DENSITY_PHI), (i + 1.0 + u) / f32(DENSITY_PHI), v, up, x - i);
}
fn manyLight(m: Many, layer: u32) -> vec4f {
  let w = (f32(layer * DENSITY_R) + 0.5 + m.up * f32(DENSITY_R - 1u)) / f32(4u * DENSITY_R);
  let a = textureSampleLevel(densityTex, linearSampler, vec3f(m.a, m.v, w), 0.0);
  let b = textureSampleLevel(densityTex, linearSampler, vec3f(m.b, m.v, w), 0.0);
  return unrooted(mix(a, b, m.f));
}
@compute @workgroup_size(64)
fn fillShared(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) i: u32) {
  let part = parts[group.y];
  let texel = group.x * 64u + i;
  let phi = PI * f32(texel % COLUMNS) / f32(COLUMNS - 1u);
  let source = vec3f(part.cosine * cos(phi), part.cosine * sin(phi), part.sine);
  let row = part.row + texel / COLUMNS;
  var first = row * (2u * SIGHT_STEPS + 2u);
  var list = row * (4u * SIGHT_STEPS + 4u);
  var smoothly = vec4f(0.0);
  var haze = vec4f(0.0);
  for (var step = 0u; step < SIGHT_STEPS; step++) {
    let at = sight[first];
    let met = sight[first + 1u];
    let mu = dot(at.zw, source.xz);
    let across = sqrt(max(1.0 - at.y * at.y, 0.0));
    let nu = dot(vec2f(at.y * at.z + across * at.w, at.y * at.w - across * at.z), source.xz);
    let r = atmo.bottomRadius + at.x;
    ${
      pairs
        ? `let more = heights[row * SIGHT_STEPS + step];
    let beam = beamAt(r, more.x, mu, more.y);
    let many = manyAt(more.z, more.w, at.y, mu, nu);`
        : `let rho = sqrt(max(at.x * (2.0 * atmo.bottomRadius + at.x), 0.0));
    let beam = beamAt(r, rho, mu, rho / toHorizon(atmo.topRadius) * (SUNLIGHT_SIZE.y - 1.0));
    let many = manyAt(texFromUnit(acos(clamp(at.y, -1.0, 1.0)) / PI, f32(DENSITY_THETA)), heightUnit(r), at.y, mu, nu);`
    }
    let phase = phaseRayleigh(nu);
    for (var layer = 0u; layer < 4u; layer++) {
      let share = taken[list + layer];
      let rayleigh = share * (bands4(atmo.rayleigh, layer) * met.x);
      let aerosol = share * (bands4(atmo.aerosol, layer) * (met.y * atmo.aerosolAlbedo));
      var lit = vec4f(0.0);
      if (beam.on) { lit = exp(-textureSampleLevel(sunlightTex, linearSampler, beam.uv, layer, 0.0)); }
      smoothly += sunlit[layer] * (rayleigh * phase * lit + (rayleigh + aerosol) * manyLight(many, layer));
      haze += sunlit[layer] * (aerosol * lit);
    }
    first += 2u;
    list += 4u;
  }
  let end = sight[first];
  if (end.x > 0.5) {
    let mu = dot(end.yz, source.xz);
    for (var layer = 0u; layer < 4u; layer++) {
      let ground = sunlightAt(0.0, mu, layer) * max(mu, 0.0) + groundDiffuse(mu, layer);
      smoothly += sunlit[layer] * (taken[list + layer] * bands4(atmo.groundAlbedo, layer) * ground / PI);
    }
  }
  smoothly = min(smoothly * part.scale, vec4f(65504.0));
  haze = min(haze * part.scale, vec4f(65504.0));
  slices[part.first + texel] = vec4u(pack2x16float(smoothly.xy), pack2x16float(smoothly.zw),
                                     pack2x16float(haze.xy), pack2x16float(haze.zw));
}`;
