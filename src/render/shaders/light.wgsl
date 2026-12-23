// All the light that one pixel sends to the eye, added before anything is exposed (requires common.wgsl). The display and
// the places that the eye adapts to (place.wgsl) both read it here, and neither knows which part of it came from what.
// The scene target holds photopic XYZ and scotopic luminance in cd/m², times the cached exposure in adaptation[13].
struct Display {
  right: vec3f, rhoEdge: f32,
  up: vec3f, projK: f32,
  forward: vec3f, aspect: f32,
  resolution: vec2f, pixelAngle: f32, glare: f32,
  sunDir: vec3f, frame: f32,
  moonDir: vec3f, mesopic: f32,
  chromatic: f32, trueMoonRadius: f32, lunarInView: f32, pointsRadiance: f32, // the points target's unit (common.wgsl pointsScale)
  xyzToRgb: mat3x3f, // linear D65 sRGB or Display P3, matching the canvas colour space
  brightAxis: vec3f, moonRadius: f32,
  observer: vec4f,   // calibration (src/render/display.ts): scotopic white x, y; cone half-chroma luminance warm, cool
  star: vec4f,       // a star's disc in view: the key of its own luminance, weight, colour adaptation left; then, of any
                     // view, the share of the naked eye's surroundings (src/render/display.ts surroundingsSeen)
  whites: vec4f, whitesTail: vec4f, // the map of whites: columns, rows, cells per pixel, zero without one; then placeAt's
  places: vec4f,     // the cells of place.wgsl: columns, rows, side in target pixels, σ of the pooling in cells
  moonSamples: array<vec4f, 24>, // projected x, y, fraction of lunar flux, padding
};
@group(0) @binding(0) var<uniform> display: Display;
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var<storage, read> adaptation: array<f32, 49>;
@group(0) @binding(3) var points: texture_2d<f32>;
@group(0) @binding(4) var lunarTex: texture_2d<f32>; // absolute lunar XYZV

fn viewDirection(pixel: vec2f) -> vec3f {
  let ndc = vec2f(pixel.x / display.resolution.x * 2.0 - 1.0, 1.0 - pixel.y / display.resolution.y * 2.0);
  let p = vec2f(ndc.x * display.aspect, ndc.y) * display.rhoEdge;
  return projectionRay(p, display.projK, display.forward, display.right, display.up);
}

/**
 * Veiling luminance of the eye's stray light: the CIE 146:2002 general disability glare equation,
 * L/E = 10/θ³ + (5/θ² + 0.1 p/θ)(1 + (A/62.5)⁴) + 0.0025 p (θ in degrees, valid 0.1°–100°), for an observer of 25
 * years with brown eyes (p = 0.5). Inside 0.1° the angle is softened so the veil stays below the source itself.
 */
fn strayLight(angleSquared: f32) -> f32 {
  let inv = inverseSqrt(angleSquared + 0.01);
  return ((10.0 * inv + 5.0 * 1.0256) * inv + 0.05 * 1.0256) * inv + 0.00125;
}

// CIE 146 describes a point. Close to the Moon, sum the contributions from the lit
// surface and earthshine. A single point at the disc centre puts a flare on the dark side.
fn lunarVeil(dir: vec3f) -> f32 {
  let radius = degrees(display.trueMoonRadius);
  let scale = display.trueMoonRadius / display.moonRadius;
  let angle = degrees(angularOffset(dir, display.moonDir));
  let dist = angle * scale;
  let far = strayLight(angle * angle);
  if (dist >= 8.0 * radius) { return far; }
  let y = normalize(cross(display.brightAxis, display.moonDir));
  let x = cross(display.moonDir, y);
  let p = degrees(vec2f(dot(dir, x), dot(dir, y))) * scale;
  var k = 0.0;
  for (var i = 0u; i < 24u; i++) {
    let sample = display.moonSamples[i];
    let d = p - radius * sample.xy;
    k += sample.z * strayLight(dot(d, d));
  }
  return mix(k, far, smoothstep(4.0 * radius, 8.0 * radius, dist));
}

/** The light drawn into the pixel: X Y Z in cd/m², V' in scotopic cd/m². */
fn drawnLight(at: vec2i) -> vec4f {
  // The cached scene at its own exposure, this frame's points at ours.
  let pointsUnit = adaptation[0] * pointsScale(adaptation[0], display.pointsRadiance);
  var s = textureLoad(scene, at, 0) / adaptation[13] + textureLoad(points, at, 0) / pointsUnit;
  if (display.lunarInView > 0.5) { s += textureLoad(lunarTex, at, 0); }
  return s;
}

/**
 * The light that the eye scatters over the place from the sources too bright for a target, XYZV: their flux at the eye
 * and where they stand. Whether they are in the image does not matter to it.
 */
fn strayLightAt(pixel: vec2f) -> vec4f {
  var stray = vec4f(0.0);
  if (display.glare > 0.5 && (adaptation[7] > 0.0 || adaptation[11] > 0.0)) {
    let dir = viewDirection(pixel);
    let sun = vec4f(adaptation[4], adaptation[5], adaptation[6], adaptation[47]);
    let moon = vec4f(adaptation[8], adaptation[9], adaptation[10], adaptation[48]);
    if (adaptation[7] > 0.0) {
      let theta = degrees(angularOffset(dir, display.sunDir));
      stray += sun * adaptation[7] * strayLight(theta * theta);
    }
    if (adaptation[11] > 0.0) { stray += moon * adaptation[11] * lunarVeil(dir); }
  }
  return stray;
}
