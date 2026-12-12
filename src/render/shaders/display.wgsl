// From scene light to display (requires common.wgsl for PI). The scene target holds photopic XYZ and scotopic
// luminance in cd/m², times the cached exposure in adaptation[13].
struct Display {
  right: vec3f, rhoEdge: f32,
  up: vec3f, projK: f32,
  forward: vec3f, aspect: f32,
  resolution: vec2f, pixelAngle: f32, glare: f32,
  sunDir: vec3f, frame: f32,
  moonDir: vec3f, mesopic: f32,
  chromatic: f32, trueMoonRadius: f32, litFraction: f32, _pad: f32,
  xyzToRgb: mat3x3f, // linear D65 sRGB or Display P3, matching the canvas colour space
  brightAxis: vec3f, moonRadius: f32,
  moonSamples: array<vec4f, 24>, // projected x, y, fraction of lunar flux, padding
};
@group(0) @binding(0) var<uniform> display: Display;
@group(0) @binding(1) var scene: texture_2d<f32>;
@group(0) @binding(2) var<storage, read> adaptation: array<f32, 16>;
@group(0) @binding(3) var points: texture_2d<f32>;
@group(0) @binding(4) var skyMask: texture_2d<f32>; // R visibility, GBA absolute lunar XYZ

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
 * Chromatic adaptation of the eye to its illuminant (adaptation[14..15]), seen on a display adapted to D65: CAT02
 * von Kries with the CIECAM02 degree of adaptation D = 1 − (1/3.6) e^{−(L_A + 42)/92}, L_A = 1/5 of the adapted
 * luminance.
 */
fn cat02(x: vec3f) -> vec3f {
  return vec3f(dot(vec3f(0.7328, 0.4296, -0.1624), x), dot(vec3f(-0.7036, 1.6975, 0.0061), x), dot(vec3f(0.0030, 0.0136, 0.9834), x));
}
fn cat02Inverse(l: vec3f) -> vec3f {
  return vec3f(dot(vec3f(1.096124, -0.278869, 0.182745), l), dot(vec3f(0.454369, 0.473533, 0.072098), l), dot(vec3f(-0.009628, -0.005698, 1.015326), l));
}
fn adaptColour(xyz: vec3f) -> vec3f {
  let x = adaptation[14];
  let y = adaptation[15];
  if (y <= 0.0) { return xyz; }
  let degree = clamp(1.0 - exp((-0.2 * adaptation[1] - 42.0) / 92.0) / 3.6, 0.0, 1.0);
  let sceneWhite = cat02(vec3f(x / y, 1.0, (1.0 - x - y) / y));
  let displayWhite = cat02(vec3f(0.95047, 1.0, 1.08883));
  let gain = degree * displayWhite / max(sceneWhite, vec3f(1e-6)) + (1.0 - degree);
  return cat02Inverse(cat02(xyz) * gain);
}

fn oetf(c: f32) -> f32 { return select(1.055 * pow(c, 1.0 / 2.4) - 0.055, 12.92 * c, c <= 0.0031308); }
fn hash3(p: vec3f) -> f32 { return fract(sin(dot(p, vec3f(12.9898, 78.233, 37.719))) * 43758.5453); }

@fragment
fn present(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let exposure = adaptation[0];
  // Absolute X Y Z (cd/m²), V' (scotopic cd/m²): the cached scene at its own exposure, this frame's points at ours.
  var s = textureLoad(scene, vec2i(position.xy), 0) / adaptation[13] + textureLoad(points, vec2i(position.xy), 0) / exposure;
  var lunar = textureLoad(skyMask, vec2i(position.xy), 0).gba;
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
  // Mesopic vision (CIE MES2): the adapted state sets the mix of cones and rods; rods see without colour.
  let m = select(1.0, adaptation[3], display.mesopic > 0.5);
  let photopic = max(s.y, 0.0);
  let scotopic = max(s.w, 0.0);
  let luminance = (m * photopic + (1.0 - m) * scotopic * 0.402) / (m + (1.0 - m) * 0.402);
  var xyz = max(s.xyz, vec3f(0.0));
  if (display.chromatic > 0.5) { xyz = max(adaptColour(xyz), vec3f(0.0)); }
  let sum = max(xyz.x + xyz.y + xyz.z, 1e-12);
  let chroma = vec2f(xyz.x, xyz.y) / sum;
  // Rod vision is achromatic with the slight blue cast of Purkinje-shifted night scenes (Jensen et al. 2000).
  let night = vec2f(0.285, 0.300);
  let c = mix(night, chroma, m);
  let colourXYZ = vec3f(c, max(0.0, 1.0 - c.x - c.y)) / max(c.y, 1e-8);
  // Tone curve on luminance (extended Reinhard, white at 12× the key), colour kept: scale all channels together.
  var exposed = colourXYZ * (luminance * exposure);
  if (lunar.y > 0.0) {
    // Local SDR exposure for the sunlit surface, independent of the camera.
    // Illuminance / projected lit solid angle estimates its mean cd/m².
    // Map a 3000 cd/m² full Moon to 1.5 before the tone curve. Compensate
    // three quarters of each stop lost at other phases, down to 50 cd/m².
    let r = sin(display.trueMoonRadius);
    let mean = adaptation[9] / (PI * r * r * max(display.litFraction, 0.001));
    let lunarExposure = (1.5 / 3000.0) * pow(3000.0 / max(mean, 50.0), 0.75);
    if (display.chromatic > 0.5) { lunar = max(adaptColour(lunar), vec3f(0.0)); }
    exposed += lunar * min(exposure, lunarExposure);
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
  let encoded = vec3f(oetf(rgb.r), oetf(rgb.g), oetf(rgb.b));
  let dither = (hash3(vec3f(position.xy, display.frame)) - 0.5) / 255.0;
  return vec4f(encoded + dither, 1.0);
}
