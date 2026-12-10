// Spectral sky radiance → L2 spherical harmonics, one workgroup per band. Output: 9 S16 coefficients (36 vec4),
// coefficient-major, so irradiance on a normal is Σ_c Â_l Y_c(n) L_c (Ramamoorthi & Hanrahan 2001).
// Requires common.wgsl for PI.
@group(0) @binding(0) var spectral: texture_2d_array<f32>;
@group(0) @binding(1) var<storage, read_write> coefficients: array<f32, 144>;

var<workgroup> partial: array<array<f32, 9>, 64>;

fn shBasis(d: vec3f) -> array<f32, 9> {
  return array<f32, 9>(
    0.282095,
    0.488603 * d.y, 0.488603 * d.z, 0.488603 * d.x,
    1.092548 * d.x * d.y, 1.092548 * d.y * d.z, 0.315392 * (3.0 * d.z * d.z - 1.0),
    1.092548 * d.x * d.z, 0.546274 * (d.x * d.x - d.y * d.y));
}

@compute @workgroup_size(64)
fn project(@builtin(local_invocation_index) li: u32, @builtin(workgroup_id) wg: vec3u) {
  let band = wg.x;
  let size = textureDimensions(spectral);
  var acc: array<f32, 9>;
  for (var c = 0u; c < 9u; c++) { acc[c] = 0.0; }
  let count = size.x * size.y;
  for (var i = li; i < count; i += 64u) {
    let p = vec2u(i % size.x, i / size.x);
    let uv = (vec2f(p) + 0.5) / vec2f(size);
    let az = uv.x * 2.0 * PI;
    let s = 1.0 - 2.0 * uv.y;
    let e = sign(s) * s * s * 0.5 * PI;
    let d = vec3f(sin(az) * cos(e), cos(az) * cos(e), sin(e));
    // dΩ = cos e · dAz · |de/dv| dv, |de/dv| = 2π|s|.
    let solidAngle = cos(e) * (2.0 * PI / f32(size.x)) * (2.0 * PI * abs(s) / f32(size.y));
    let l = textureLoad(spectral, p, band / 4u, 0)[band % 4u] * solidAngle;
    let y = shBasis(d);
    for (var c = 0u; c < 9u; c++) { acc[c] += l * y[c]; }
  }
  partial[li] = acc;
  workgroupBarrier();
  if (li == 0u) {
    for (var c = 0u; c < 9u; c++) {
      var sum = 0.0;
      for (var k = 0u; k < 64u; k++) { sum += partial[k][c]; }
      coefficients[c * 16u + band] = sum;
    }
  }
}
