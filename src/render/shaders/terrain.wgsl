// Procedural landscape around the observer, generated once per site. One height function of world position
// (metres, ENU, the observer's ground point at the origin); the cascades only sample it at different spacings, so
// the surface is the same for every view (no camera-dependent detail inside the model).
struct TerrainParams { halfExtent: vec2f, seed: f32, size: f32 };
@group(0) @binding(0) var<uniform> params: TerrainParams;
@group(0) @binding(1) var heightsOut: texture_storage_2d_array<r32float, write>;
@group(0) @binding(2) var heightsIn: texture_2d_array<f32>;
@group(0) @binding(3) var normalsOut: texture_storage_2d_array<rgba16float, write>;

fn hash2(p: vec2f) -> vec2f {
  var q = vec2f(dot(p, vec2f(127.1, 311.7)), dot(p, vec2f(269.5, 183.3)));
  return fract(sin(q) * 43758.5453) * 2.0 - 1.0;
}
/** Gradient noise in [-1, 1]. */
fn gnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = dot(hash2(i), f);
  let b = dot(hash2(i + vec2f(1.0, 0.0)), f - vec2f(1.0, 0.0));
  let c = dot(hash2(i + vec2f(0.0, 1.0)), f - vec2f(0.0, 1.0));
  let d = dot(hash2(i + vec2f(1.0, 1.0)), f - vec2f(1.0, 1.0));
  return 1.4 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
fn fbm(p: vec2f, octaves: u32) -> f32 {
  var sum = 0.0;
  var amp = 0.5;
  var q = p;
  let rot = mat2x2f(0.8, 0.6, -0.6, 0.8);
  for (var i = 0u; i < octaves; i++) {
    sum += amp * gnoise(q);
    q = rot * q * 2.03 + vec2f(17.1, 9.2);
    amp *= 0.5;
  }
  return sum;
}
/** Ridged multifractal: sharp crests, eroded-looking valleys (Musgrave). Output ~[0, 1]. */
fn ridged(p: vec2f, octaves: u32) -> f32 {
  var sum = 0.0;
  var amp = 0.55;
  var weight = 1.0;
  var q = p;
  let rot = mat2x2f(0.8, 0.6, -0.6, 0.8);
  for (var i = 0u; i < octaves; i++) {
    var n = 1.0 - abs(gnoise(q));
    n = n * n * weight;
    weight = clamp(n * 1.6, 0.0, 1.0);
    sum += amp * n;
    q = rot * q * 2.07 + vec2f(3.7, 11.3);
    amp *= 0.48;
  }
  return sum;
}

fn rawHeight(pIn: vec2f) -> f32 {
  let s = vec2f(params.seed * 13.37, params.seed * 7.91);
  let p = pIn + s * 1000.0;
  let d = length(pIn);
  // Mountain ranges cover part of the land (a low-frequency regional field); elsewhere the land is open, so much
  // of the horizon stays low, as a planetarium needs. Ranges rise from a few km out; hills and swells everywhere.
  let region = smoothstep(-0.05, 0.3, fbm(p / 95000.0, 3) + 0.05);
  let mask = smoothstep(3000.0, 16000.0, d) * region;
  let warp = vec2f(fbm(p / 23000.0, 4), fbm(p / 23000.0 + vec2f(5.2, 1.3), 4)) * 7000.0;
  let r = ridged((p + warp) / 15000.0, 8);
  let massif = pow(max(r, 0.0), 1.7) * 3000.0 + fbm(p / 40000.0, 3) * 600.0;
  let swell = fbm(p / 12000.0, 4) * 220.0 * smoothstep(800.0, 6000.0, d);
  let hills = fbm(p / 2600.0, 6) * 90.0 + fbm(p / 420.0, 5) * 12.0;
  let valleyFloor = 20.0 * smoothstep(0.0, 1500.0, d);
  return massif * mask + swell + hills * (0.35 + 0.65 * smoothstep(80.0, 1500.0, d)) + valleyFloor;
}
fn height(p: vec2f) -> f32 { return rawHeight(p) - rawHeight(vec2f(0.0)); }

fn texelPosition(id: vec2u, layer: u32) -> vec2f {
  let h = params.halfExtent[layer];
  // Texel centres: x east, y north; row 0 at the south edge.
  return (vec2f(id) + 0.5) / params.size * 2.0 * h - h;
}

@compute @workgroup_size(8, 8)
fn generateHeights(@builtin(global_invocation_id) id: vec3u) {
  let n = u32(params.size);
  if (id.x >= n || id.y >= n) { return; }
  textureStore(heightsOut, id.xy, id.z, vec4f(height(texelPosition(id.xy, id.z)), 0.0, 0.0, 0.0));
}

@compute @workgroup_size(8, 8)
fn generateNormals(@builtin(global_invocation_id) id: vec3u) {
  let n = i32(params.size);
  if (i32(id.x) >= n || i32(id.y) >= n) { return; }
  let p = vec2i(id.xy);
  let l = id.z;
  let spacing = 2.0 * params.halfExtent[l] / params.size;
  let hx0 = textureLoad(heightsIn, clamp(p - vec2i(1, 0), vec2i(0), vec2i(n - 1)), l, 0).x;
  let hx1 = textureLoad(heightsIn, clamp(p + vec2i(1, 0), vec2i(0), vec2i(n - 1)), l, 0).x;
  let hy0 = textureLoad(heightsIn, clamp(p - vec2i(0, 1), vec2i(0), vec2i(n - 1)), l, 0).x;
  let hy1 = textureLoad(heightsIn, clamp(p + vec2i(0, 1), vec2i(0), vec2i(n - 1)), l, 0).x;
  let normal = normalize(vec3f(-(hx1 - hx0) / (2.0 * spacing), -(hy1 - hy0) / (2.0 * spacing), 1.0));
  textureStore(normalsOut, id.xy, l, vec4f(normal, 0.0));
}
