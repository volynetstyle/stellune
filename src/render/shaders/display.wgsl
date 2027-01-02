// From scene light to display (requires common.wgsl for PI). The scene target holds photopic XYZ and scotopic
// luminance in cd/m², times the cached exposure in adaptation[13].
struct Display {
  right: vec3f, rhoEdge: f32,
  up: vec3f, projK: f32,
  forward: vec3f, aspect: f32,
  resolution: vec2f, pixelAngle: f32, glare: f32,
  sunDir: vec3f, frame: f32,     // the middle of what has risen of each disc as it is drawn
  moonDir: vec3f, mesopic: f32,
  chromatic: f32, trueMoonRadius: f32, lunarInView: f32, pointsRadiance: f32, // the points target's unit (common.wgsl pointsScale)
  xyzToRgb: mat3x3f, // linear D65 sRGB or Display P3, matching the canvas colour space
  brightAxis: vec3f, moonRadius: f32,
  observer: vec4f,   // calibration (src/render/display.ts): scotopic white x, y; cone half-chroma luminance warm, cool
  star: vec4f,       // a star's disc in view: the key of its own luminance, weight, colour adaptation left; then the
                     // Moon's stray light at the middle of its disc, cd/m² per lux
  whites: vec4f, whitesTail: vec4f, // the map of whites: columns, rows, cells per pixel, zero without one; then placeAt's
  moonSamples: array<vec4f, 24>, // projected x, y, fraction of lunar flux; in the first, the mean earthshine
                                 // of the disc, cd/m² per lux of the Moon
};
@group(0) @binding(0) var<uniform> display: Display;
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var<storage, read> adaptation: array<f32, 48>;
@group(0) @binding(3) var points: texture_2d<f32>;
@group(0) @binding(4) var lunarTex: texture_2d<f32>; // absolute lunar XYZV
@group(0) @binding(5) var whites: texture_2d<f32>; // the gains of every place less 1 (white.wgsl)
@group(0) @binding(6) var between: sampler;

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

/**
 * What earthshine adds to the Moon's disc on the display, as luminance at the exposure of the sunlit part. At that exposure
 * it is black, yet the eye sees both, for it adapts to each place. It is shown by its contrast C with what lies before the
 * eye, the sky and the stray light of the Moon itself, as C / (C + H), the saturating response to contrast (Naka & Rushton
 * 1966). So it is plain beside a thin crescent and lost in the glare of a gibbous Moon, with no rule for the phase. By day
 * both exposures are nearly one and nothing is added. K and H are a choice of the display, not a measurement.
 *
 * The measure is the mean earthshine of the disc and not the pixel's own light, which is as dim on a sunlit Moon at the
 * horizon, at the terminator and in the coloured rim that refraction leaves. A pixel lighter than that gets at most half as
 * much again, and the fourth powers leave the sunlit surface as it was.
 */
const DIM_LIGHT = 0.25; // K, on the scale where mid-grey is 0.18
const HALF_CONTRAST = 0.25; // H
fn earthshineShown(luminance: f32) -> f32 {
  let own = luminance * adaptation[31];
  let earthshine = adaptation[9] * display.moonSamples[0].w;
  if (own <= 0.0 || earthshine <= 0.0) { return 0.0; }
  let contrast = earthshine / max(adaptation[1] + adaptation[9] * adaptation[11] * display.star.w, 1e-6);
  let level = DIM_LIGHT * contrast / (contrast + HALF_CONTRAST) * max(0.0, 1.0 - adaptation[31] / adaptation[0]);
  let dim = level * 1.5 * luminance / (luminance + 0.5 * earthshine);
  let most = max(own, dim);
  let least = min(own, dim) / most;
  return (most * sqrt(sqrt(1.0 + least * least * least * least)) - own) / adaptation[31];
}

/** Chromatic adaptation of the eye, seen on a display adapted to D65: CAT02 von Kries gains (adapt.wgsl, white.wgsl). */
fn cat02Inverse(l: vec3f) -> vec3f {
  return vec3f(dot(vec3f(1.096124, -0.278869, 0.182745), l), dot(vec3f(0.454369, 0.473533, 0.072098), l), dot(vec3f(-0.009628, -0.005698, 1.015326), l));
}
/**
 * Where a pixel lies between the centres of the cells, counted in cells; `tail` is the steeper line through the last two
 * centres, of which the frame cuts the cell of the last one (src/render/display.ts whitePlane).
 */
fn placeAt(pixel: vec2f, cells: vec2f, perPixel: f32, tail: vec4f) -> vec2f {
  return clamp(max(pixel * perPixel - 0.5, pixel * tail.xy + tail.zw), vec2f(0.0), cells - 1.0);
}
/**
 * The gains at a pixel. A magnified view has a white of its own at every place, between the cells of white.wgsl's grid;
 * to the naked eye one state serves the whole view.
 */
fn gainsAt(pixel: vec2f) -> vec3f {
  if (display.whites.z == 0.0) { return vec3f(adaptation[28], adaptation[29], adaptation[30]); }
  let place = placeAt(pixel, display.whites.xy, display.whites.z, display.whitesTail);
  return 1.0 + textureSampleLevel(whites, between, (place + 0.5) / vec2f(textureDimensions(whites)), 0.0).xyz;
}
fn adaptColour(xyz: vec3f, gains: vec3f) -> vec3f { return cat02Inverse(cat02(xyz) * gains); }

fn oetf(c: f32) -> f32 { return select(1.055 * pow(c, 1.0 / 2.4) - 0.055, 12.92 * c, c <= 0.0031308); }
fn hash3(p: vec3f) -> f32 { return fract(sin(dot(p, vec3f(12.9898, 78.233, 37.719))) * 43758.5453); }

/** What a pixel shows, encoded, before dithering. */
fn shown(position: vec2f) -> vec3f {
  // #if DEV
  if (display.glare < 0.0) {
    let deltaY = textureLoad(scene, vec2i(position.xy), 0).y / adaptation[13];
    return vec3f(oetf(clamp(deltaY * -display.glare / 0.003, 0.0, 1.0)));
  }
  // #endif
  let exposure = adaptation[0];
  // Absolute X Y Z (cd/m²), V' (scotopic cd/m²): the cached scene at its own exposure, this frame's points at ours.
  let pointsUnit = exposure * pointsScale(exposure, display.pointsRadiance);
  var s = textureLoad(scene, vec2i(position.xy), 0) / adaptation[13] + textureLoad(points, vec2i(position.xy), 0) / pointsUnit;
  var lunar = vec3f(0.0);
  if (display.lunarInView > 0.5) {
    lunar = textureLoad(lunarTex, vec2i(position.xy), 0).rgb;
    // In the colour of the Moon's light: a rim of one colour stays as dim as it is.
    lunar += vec3f(adaptation[8], adaptation[9], adaptation[10]) / max(adaptation[9], 1e-12) * earthshineShown(lunar.y);
  }
  if (display.glare > 0.5 && (adaptation[7] > 0.0 || adaptation[11] > 0.0)) {
    let dir = viewDirection(position.xy);
    let sun = vec4f(adaptation[4], adaptation[5], adaptation[6], adaptation[7]);
    let moon = vec4f(adaptation[8], adaptation[9], adaptation[10], adaptation[11]);
    var g = vec3f(0.0);
    if (sun.w > 0.0) {
      let theta = degrees(angularOffset(dir, display.sunDir));
      g += sun.xyz * sun.w * strayLight(theta * theta);
    }
    if (moon.w > 0.0) { lunar += moon.xyz * moon.w * lunarVeil(dir); }
    // Stray light has the source's colour; its scotopic part follows its photopic part.
    s += vec4f(g, g.y * max(s.w / max(s.y, 1e-12), 1.0));
  }
  // Mesopic vision (CIE MES2): the adapted state sets the mix of cones and rods for luminance.
  let m = select(1.0, adaptation[3], display.mesopic > 0.5);
  let photopic = max(s.y, 0.0);
  let scotopic = max(s.w, 0.0);
  // A star's disc has an exposure of its own, as the Moon has: its luminance, which the meter reads, at display.star.x.
  var tone = exposure;
  if (display.star.y > 0.0) { tone = exp(mix(log(exposure), log(display.star.x / adaptation[1]), display.star.y)); }
  let luminance = (m * photopic + (1.0 - m) * scotopic * 0.402) / (m + (1.0 - m) * 0.402);
  var xyz = max(s.xyz, vec3f(0.0));
  // The sky lights neither the star nor the eye that looks at it.
  let gains = gainsAt(position.xy);
  if (display.chromatic > 0.5) { xyz = max(mix(xyz, adaptColour(xyz, gains), display.star.z), vec3f(0.0)); }
  let sum = max(xyz.x + xyz.y + xyz.z, 1e-12);
  let chroma = vec2f(xyz.x, xyz.y) / sum;
  // Colour: the stimulus and the adaptation state stay separate. The stimulus is this pixel's own photopic luminance
  // (sky, ground, and the stars and planets drawn over them); the state is the eye's adapted mix of cones and rods.
  // The cones carry the chroma when the state is cone-driven (m) or the stimulus alone is bright enough for them
  // (coneChroma), whichever holds; the rest is rod vision, shown at the display mapping's scotopic white.
  let cones = 1.0 - (1.0 - m) * (1.0 - coneChroma(photopic, xyz, display.observer.zw));
  let c = mix(display.observer.xy, chroma, cones);
  let colourXYZ = vec3f(c, max(0.0, 1.0 - c.x - c.y)) / max(c.y, 1e-8);
  // Tone curve on luminance (extended Reinhard, white at 12× the key), colour kept: scale all channels together.
  var exposed = colourXYZ * (luminance * tone);
  if (lunar.y > 0.0) {
    // Local SDR exposure for the sunlit surface, independent of the camera.
    // Illuminance / projected lit solid angle estimates its mean cd/m².
    // Map a 3000 cd/m² full Moon to 1.5 before the tone curve. Compensate
    // three quarters of each stop lost at other phases and in the air.
    if (display.chromatic > 0.5) { lunar = max(adaptColour(lunar, gains), vec3f(0.0)); }
    exposed += lunar * adaptation[31];
  }
  let y = exposed.y;
  let white = 12.0;
  let gain = (1.0 + y / (white * white)) / (1.0 + y);
  let mapped = y * gain;
  var rgb = display.xyzToRgb * exposed * gain;
  // Gamut: desaturate toward the mapped luminance instead of clipping channels independently.
  let maxc = max(rgb.r, max(rgb.g, rgb.b));
  if (maxc > 1.0) { rgb = mix(vec3f(mapped), rgb, clamp((1.0 - mapped) / max(maxc - mapped, 1e-6), 0.0, 1.0)); }
  let minc = min(rgb.r, min(rgb.g, rgb.b));
  if (minc < 0.0) { rgb = mix(vec3f(mapped), rgb, mapped / max(mapped - minc, 1e-6)); }
  rgb = clamp(rgb, vec3f(0.0), vec3f(1.0));
  return vec3f(oetf(rgb.r), oetf(rgb.g), oetf(rgb.b));
}

@fragment
fn present(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let encoded = shown(position.xy);
  // #if DEV
  if (display.glare < 0.0) { return vec4f(encoded, 1.0); }
  // #endif
  let dither = (hash3(vec3f(position.xy, display.frame)) - 0.5) / 255.0;
  return vec4f(encoded + dither, 1.0);
}

const BACKDROP = vec2f(128.0, 64.0); // src/render/backdrop.ts
/** One cell of what lies behind the labels: mean and deviation of the encoded luma of 4 × 4 pixels spread over it. */
@fragment
fn backdrop(@builtin(position) cell: vec4f) -> @location(0) vec4f {
  var sum = 0.0;
  var squares = 0.0;
  for (var i = 0u; i < 16u; i++) {
    let at = floor(cell.xy) + (vec2f(f32(i % 4u), f32(i / 4u)) + 0.5) / 4.0;
    let pixel = min(floor(at / BACKDROP * display.resolution), display.resolution - 1.0) + 0.5;
    let y = dot(shown(pixel), vec3f(0.2126, 0.7152, 0.0722));
    sum += y;
    squares += y * y;
  }
  let mean = sum / 16.0;
  return vec4f(mean, sqrt(max(squares / 16.0 - mean * mean, 0.0)), 0.0, 1.0);
}
