// From the light of a pixel to the display (requires common.wgsl, eye.wgsl, light.wgsl). One mapping for all of it: what
// it depends on is the state of the eye, the place and the light around it, never what sent the light.
@group(1) @binding(0) var whites: texture_2d<f32>; // the gains of every place less 1 (white.wgsl)
@group(1) @binding(1) var between: sampler;
@group(1) @binding(2) var<storage, read> places: array<vec2f>; // what the cells ask their places to adapt to (place.wgsl)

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

/** XYZ of unit luminance: the chroma as far as the cones carry it. */
fn coloured(chroma: vec2f, cones: f32) -> vec3f {
  let c = mix(display.observer.xy, chroma, cones);
  return vec3f(c, max(0.0, 1.0 - c.x - c.y)) / max(c.y, 1e-8);
}

/** The most a place adapts to, cd/m²: about a sunlit ground. The Sun dazzles. A choice of the display. */
const BRIGHTEST: f32 = 8000.0;

/** What the cells ask of a pixel's place, bilinear between their centres: photopic and scotopic luminance. */
fn askedAt(pixel: vec2f) -> vec2f {
  let cells = vec2u(display.places.xy);
  let p = clamp(pixel / display.places.z - 0.5, vec2f(0.0), display.places.xy - 1.0);
  let a = vec2u(p);
  let b = min(a + 1u, cells - 1u);
  let t = p - vec2f(a);
  return mix(mix(places[a.y * cells.x + a.x], places[a.y * cells.x + b.x], t.x),
             mix(places[b.y * cells.x + a.x], places[b.y * cells.x + b.x], t.x), t.y);
}

/**
 * The state of the retina at a place: its exposure and its MES2 m. The place adapts to the brightest of three lights: what
 * the eye as a whole is adapted to (`whole`), the bright light that fills the place (place.wgsl), and what the eye scatters there.
 */
fn placeState(pixel: vec2f, stray: vec4f, whole: f32, m: f32) -> vec2f {
  var light = askedAt(pixel);
  var asked = mesopicLuminance(light.x, light.y, m);
  let veil = mesopicLuminance(stray.y, stray.w, m);
  if (veil > asked) {
    light = stray.yw;
    asked = veil;
  }
  let adapted = max(whole, min(asked, BRIGHTEST));
  // Its own rods and cones see that light, and the eye's as far as the two do not differ.
  let own = light * (adapted / max(asked, 1e-30)) * (1.0 - whole / adapted) + vec2f(adaptation[1], adaptation[2]);
  let state = select(1.0, mes2(own.x, own.y), display.mesopic > 0.5);
  let seen = mesopicLuminance(own.x, own.y, state);
  return vec2f(min(adaptation[0], placeKey(seen, whole) / seen), state);
}

/** What a pixel shows, encoded, before dithering. */
fn shown(position: vec2f) -> vec3f {
  // #if DEV
  if (display.glare < 0.0) {
    let deltaY = textureLoad(scene, vec2i(position.xy), 0).y / adaptation[13];
    return vec3f(oetf(clamp(deltaY * -display.glare / 0.003, 0.0, 1.0)));
  }
  // #endif
  let exposure = adaptation[0];
  let stray = strayLightAt(position.xy);
  let s = drawnLight(vec2i(position.xy)) + stray;
  // Mesopic vision (CIE MES2): the adapted state sets the mix of cones and rods for luminance.
  let m = select(1.0, adaptation[3], display.mesopic > 0.5);
  let photopic = max(s.y, 0.0);
  let scotopic = max(s.w, 0.0);
  let luminance = mesopicLuminance(photopic, scotopic, m);
  var xyz = max(s.xyz, vec3f(0.0));
  // The sky lights neither a star that fills the view nor the eye that looks at it.
  let gains = gainsAt(position.xy);
  if (display.chromatic > 0.5) { xyz = max(mix(xyz, adaptColour(xyz, gains), display.star.z), vec3f(0.0)); }
  let sum = max(xyz.x + xyz.y + xyz.z, 1e-12);
  let chroma = vec2f(xyz.x, xyz.y) / sum;
  // Colour: the stimulus and the adaptation state stay separate. The stimulus is this pixel's own photopic luminance;
  // the state is the eye's adapted mix of cones and rods.
  // The cones carry the chroma when the state is cone-driven (m) or the stimulus alone is bright enough for them
  // (coneChroma), whichever holds; the rest is rod vision, shown at the display mapping's scotopic white.
  let response = coneChroma(photopic, xyz, display.observer.zw);
  // Up to twice what the eye as a whole is adapted to, its state serves every place.
  let whole = mesopicLuminance(adaptation[1], adaptation[2], m);
  var exposed: vec3f;
  if (luminance <= 2.0 * whole) {
    exposed = coloured(chroma, 1.0 - (1.0 - m) * (1.0 - response)) * (luminance * exposure);
  } else {
    // Beyond, the place answers for what it gets more than that, in the state of its own. The step between the two states
    // never makes more light darker.
    let place = placeState(position.xy, stray, whole, m);
    let beyond = place.x * mesopicLuminance(photopic, scotopic, place.y) * (1.0 - whole / luminance);
    let within = exposure * whole;
    exposed = coloured(chroma, 1.0 - (1.0 - m) * (1.0 - response)) * max(within, 2.0 * within - beyond) +
              coloured(chroma, 1.0 - (1.0 - place.y) * (1.0 - response)) * beyond;
  }
  // The disc of a star in extreme zoom is seen through a filter: its luminance, by which the meter weighs, at display.star.x.
  if (display.star.y > 0.0) {
    let filtered = luminance * display.star.x / adaptation[31];
    exposed *= pow(max(filtered, 1e-30) / max(exposed.y, 1e-30), display.star.y);
  }
  // Tone curve on luminance (extended Reinhard, white at 12× the key), colour kept: scale all channels together.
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
