// Precomputation of the atmosphere lookups (requires common.wgsl, atmosphere.wgsl).
@group(1) @binding(0) var lutOut: texture_storage_2d_array<rgba16float, write>;

fn store4(p: vec2u, v: S16) {
  textureStore(lutOut, p, 0, v.a);
  textureStore(lutOut, p, 1, v.b);
  textureStore(lutOut, p, 2, v.c);
  textureStore(lutOut, p, 3, v.d);
}

/** Optical depth from (r, μ) to the top, 160 steps dense near the start (the air is densest there). */
@compute @workgroup_size(8, 8)
fn transmittance(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 256u || id.y >= 64u) { return; }
  let rm = transmittanceRMu((vec2f(id.xy) + 0.5) / TRANSMITTANCE_SIZE);
  let origin = vec3f(0.0, 0.0, rm.x);
  let dir = vec3f(sqrt(max(0.0, 1.0 - rm.y * rm.y)), 0.0, rm.y);
  let tMax = max(raySphere(origin, dir, atmo.topRadius).y, 0.0);
  var depth = s16(0.0);
  var tPrev = 0.0;
  let steps = 160u;
  for (var i = 0u; i < steps; i++) {
    let s = (f32(i) + 1.0) / f32(steps);
    let t = tMax * s * s;
    let dt = t - tPrev;
    let pos = origin + dir * (tPrev + 0.5 * dt);
    tPrev = t;
    depth = sAdd(depth, sScale(extinction(medium(length(pos))), dt));
  }
  store4(id.xy, depth);
}

/**
 * Hillaire (2020) multiple scattering: second-order light L2 and the transfer f_ms for isotropic phase, summed as
 * a geometric series Ψ_ms = L2 / (1 − f_ms). Per unit source irradiance, per band. 64 directions × 24 steps.
 */
@compute @workgroup_size(8, 8, 4)
fn multipleScatteringLut(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(MULTIPLE_SIZE))) { return; }
  let uv = (vec2f(id.xy) + 0.5) / MULTIPLE_SIZE;
  let muS = tan((unitFromTex(uv.x, MULTIPLE_SIZE.x) * 2.0 - 1.0) * MULTIPLE_ANGLE) / 6.0;
  let h = unitFromTex(uv.y, MULTIPLE_SIZE.y);
  let r = atmo.bottomRadius + max(1e-3, h * h * (atmo.topRadius - atmo.bottomRadius));
  let origin = vec3f(0.0, 0.0, r);
  let sunDir = vec3f(sqrt(max(0.0, 1.0 - muS * muS)), 0.0, muS);
  let kr = bands4(atmo.rayleigh, id.z);
  let ka = bands4(atmo.aerosol, id.z);
  let ko = bands4(atmo.ozone, id.z);
  var second = vec4f(0.0);
  var transfer = vec4f(0.0);
  // Azimuths ±φ are equivalent. Spend the saved directions on grazing rays, the paths
  // that still carry daylight across the terminator. d cosθ / dx = 2|x|.
  for (var a = 0u; a < 16u; a++) {
    let x = (f32(a) + 0.5) / 8.0 - 1.0;
    let cosTheta = x * abs(x);
    let weight = 2.0 * abs(x) / 64.0;
    for (var b = 0u; b < 4u; b++) {
      let phi = PI * (f32(b) + 0.5) / 4.0;
      let sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
      let dir = vec3f(sinTheta * cos(phi), sinTheta * sin(phi), cosTheta);
      // The incoming first bounce retains its phase function. Only subsequent orders are isotropic.
      let c = dot(dir, sunDir);
      let phaseR = phaseRayleigh(c);
      let phaseM = phaseAerosol(c, atmo.aerosolG);
      let seg = atmosphereSegment(origin, dir);
      let steps = 24u;
      var trans = vec4f(1.0);
      var tPrev = 0.0;
      var lum = vec4f(0.0);
      var f = vec4f(0.0);
      for (var i = 0u; i < steps; i++) {
        let s = (f32(i) + 1.0) / f32(steps);
        let t = seg.x * s * s;
        let dt = t - tPrev;
        let pos = origin + dir * (tPrev + 0.5 * dt);
        tPrev = t;
        let rr = length(pos);
        let m = medium(rr);
        let rayleigh = kr * m.rayleigh;
        let aerosol = ka * m.aerosol;
        let depth = (rayleigh + aerosol + ko * m.ozone) * dt;
        let segT = exp(-depth);
        let integ = trans * (expIntegral4(depth, segT) * dt);
        let beam = beam4(rr, dot(pos / rr, sunDir), 0.0, id.z);
        let scattering = aerosol * atmo.aerosolAlbedo;
        lum += integ * ((rayleigh * phaseR + scattering * phaseM) * beam);
        f += integ * (rayleigh + scattering);
        trans *= segT;
      }
      if (seg.y > 0.5) {
        let pos = origin + dir * seg.x;
        let up = normalize(pos);
        let muG = dot(up, sunDir);
        let beam = beam4(length(pos), muG, 0.0, id.z);
        lum += trans * beam * bands4(atmo.groundAlbedo, id.z) * (max(muG, 0.0) / PI);
      }
      second += lum * weight;
      transfer += f * weight;
    }
  }
  textureStore(lutOut, id.xy, id.z, MULTIPLE_SCALE * second / max(1.0 - transfer, vec4f(1e-3)));
}
