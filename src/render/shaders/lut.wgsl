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
@compute @workgroup_size(8, 8)
fn multipleScatteringLut(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 32u || id.y >= 32u) { return; }
  let uv = (vec2f(id.xy) + 0.5) / MULTIPLE_SIZE;
  let muS = unitFromTex(uv.x, MULTIPLE_SIZE.x) * 2.0 - 1.0;
  let r = atmo.bottomRadius + unitFromTex(uv.y, MULTIPLE_SIZE.y) * (atmo.topRadius - atmo.bottomRadius) + 1e-3;
  let origin = vec3f(0.0, 0.0, r);
  let sunDir = vec3f(sqrt(max(0.0, 1.0 - muS * muS)), 0.0, muS);
  let isotropic = 1.0 / (4.0 * PI);
  var second = s16(0.0);
  var transfer = s16(0.0);
  let n = 8u;
  for (var a = 0u; a < n; a++) {
    for (var b = 0u; b < n; b++) {
      // Stratified uniform directions on the sphere.
      let cosTheta = 1.0 - 2.0 * (f32(a) + 0.5) / f32(n);
      let phi = 2.0 * PI * (f32(b) + 0.5) / f32(n);
      let sinTheta = sqrt(max(0.0, 1.0 - cosTheta * cosTheta));
      let dir = vec3f(sinTheta * cos(phi), sinTheta * sin(phi), cosTheta);
      let seg = atmosphereSegment(origin, dir);
      let steps = 24u;
      var depth = s16(0.0);
      var tPrev = 0.0;
      var lum = s16(0.0);
      var f = s16(0.0);
      for (var i = 0u; i < steps; i++) {
        let s = (f32(i) + 1.0) / f32(steps);
        let t = seg.x * s * s;
        let dt = t - tPrev;
        let pos = origin + dir * (tPrev + 0.5 * dt);
        tPrev = t;
        let rr = length(pos);
        let m = medium(rr);
        let sigmaT = extinction(m);
        let sigmaS = sAdd(sScale(atmo.rayleigh, m.rayleigh), sScale(atmo.aerosol, m.aerosol * atmo.aerosolAlbedo));
        let segT = sExpNeg(sScale(sigmaT, dt));
        let integ = sMul(sExpNeg(depth), sDiv(sSub(s16(1.0), segT), sMax(sigmaT, 1e-12)));
        let beam = sourceBeam(rr, dot(pos / rr, sunDir), 0.0);
        lum = sAdd(lum, sMul(integ, sMul(sigmaS, sScale(beam, isotropic))));
        f = sAdd(f, sMul(integ, sigmaS));
        depth = sAdd(depth, sScale(sigmaT, dt));
      }
      if (seg.y > 0.5) {
        let pos = origin + dir * seg.x;
        let up = normalize(pos);
        let muG = dot(up, sunDir);
        let beam = sourceBeam(length(pos), muG, 0.0);
        lum = sAdd(lum, sMul(sExpNeg(depth), sScale(sMul(beam, atmo.groundAlbedo), max(muG, 0.0) / PI)));
      }
      // Uniform sphere sampling: ∫ g p_u dω ≈ (1/N) Σ g.
      second = sAdd(second, lum);
      transfer = sAdd(transfer, f);
    }
  }
  let count = f32(n * n);
  second = sScale(second, 1.0 / count);
  transfer = sScale(transfer, 1.0 / count);
  store4(id.xy, sDiv(second, sMax(sSub(s16(1.0), transfer), 1e-3)));
}
