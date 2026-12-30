// The last picture over the new one while it gives way to it (src/render/fade.ts): where the camera, and the sky with it,
// has turned meanwhile, what it shows has moved, and it is read where that was (requires common.wgsl).
struct Fade {
  turn: mat3x3f,  // from the axes of the camera now (right, up, forward) to those of the last picture
  size: vec2f,    // pixels
  edge: f32, k: f32,          // the projection now
  lastEdge: f32, lastK: f32,  // and that of the last picture
  share: f32,     // of the last picture
  feather: f32,   // at the edge of the last picture, in half heights of it; 0 where nothing has moved
};
@group(0) @binding(0) var<uniform> fade: Fade;
@group(0) @binding(1) var last: texture_2d<f32>;
@group(0) @binding(2) var between: sampler;

@fragment
fn giveWay(@builtin(position) position: vec4f) -> @location(0) vec4f {
  if (fade.feather == 0.0) { return vec4f(textureLoad(last, vec2u(position.xy), 0).rgb, fade.share); }
  let aspect = fade.size.x / fade.size.y;
  let p = vec2f(position.x * 2.0 - fade.size.x, fade.size.y - position.y * 2.0) / fade.size.y * fade.edge;
  let ray = projectionRay(p, fade.k, fade.turn[2], fade.turn[0], fade.turn[1]);
  // As project in points.wgsl, in half heights.
  var at = vec2f(1e9);
  if (fade.lastK <= 1.0) {
    if (ray.z > 0.0) { at = ray.xy / (ray.z * fade.lastEdge); }
  } else {
    let lateral = length(ray.xy);
    let theta = atan2(lateral, ray.z);
    if (theta < fade.lastK * 0.5 * PI * 0.999) {
      at = ray.xy * (fade.lastK * tan(theta / fade.lastK) / max(lateral, 1e-12) / fade.lastEdge);
    }
  }
  let inside = min(aspect - abs(at.x), 1.0 - abs(at.y));
  let uv = vec2f(0.5 + 0.5 * at.x / aspect, 0.5 - 0.5 * at.y);
  return vec4f(textureSampleLevel(last, between, uv, 0.0).rgb, fade.share * clamp(inside / fade.feather, 0.0, 1.0));
}
