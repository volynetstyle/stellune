// The state of one place of the retina (requires common.wgsl): what adapt.wgsl finds for the eye as a whole, white.wgsl
// for the colour of every place of a magnified view, and place.wgsl and display.wgsl for the light of every place.

/** The MES2 coefficient of a state, CIE 191:2010: 0 for rods alone, 1 for cones alone. */
fn mes2(photopic: f32, scotopic: f32) -> f32 {
  if (0.767 + 0.3334 * log10f(max(scotopic, 1e-12)) <= 0.0) { return 0.0; }
  if (0.767 + 0.3334 * log10f(max(photopic, 1e-12)) >= 1.0) { return 1.0; }
  var lo = 0.0;
  var hi = 1.0;
  for (var i = 0u; i < 30u; i++) {
    let m = 0.5 * (lo + hi);
    let l = (m * photopic + (1.0 - m) * scotopic * 0.402) / (m + (1.0 - m) * 0.402);
    if (l > pow(10.0, (m - 0.767) / 0.3334)) { lo = m; } else { hi = m; }
  }
  return 0.5 * (lo + hi);
}

/** The luminance of a light to a state m. */
fn mesopicLuminance(photopic: f32, scotopic: f32, m: f32) -> f32 {
  return (m * photopic + (1.0 - m) * scotopic * 0.402) / (m + (1.0 - m) * 0.402);
}

/**
 * The display key: how light the luminance that the eye is adapted to is shown. Adaptation does not cancel brightness.
 * From 50 cd/m², which is shown mid-grey, the key grows with the cube root of the luminance, as the signal of a fully
 * adapted eye does in CIECAM02 (CIE 159:2004, the luminance-level factor F_L): a bright disc stays brighter than a dim
 * one although each has the eye to itself. Below, a night scene stays dark (a choice of the display, not a measurement).
 */
fn displayKey(luminance: f32) -> f32 {
  let x = clamp((log10f(max(luminance, 1e-6)) + 3.5) / (log10f(50.0) + 3.5), 0.0, 1.0);
  return 0.035 * pow(0.18 / 0.035, x) * pow(max(luminance / 50.0, 1.0), 1.0 / 3.0);
}

/**
 * The key of a place adapted to more than the eye as a whole: displayKey up to `whole`, and at least to 50 cd/m², from there
 * the fourth root, so that of two bright things in one view the brighter one looks it. A choice of the display.
 */
fn placeKey(luminance: f32, whole: f32) -> f32 {
  let top = max(whole, 50.0);
  return displayKey(min(luminance, top)) * pow(max(luminance / top, 1.0), 0.25);
}

/**
 * CAT02 gains of an eye adapted in full to a light, for a display adapted to D65: von Kries with the CIECAM02 degree at
 * L_A = Y / 5. Adaptation to the colour of a light is the cones' own: the degree weakens with their chromatic response
 * to that light (coneChroma) unless the state there is cone-driven (m, 1 where rods are left out), as the display's chroma
 * does for each stimulus.
 */
fn chromaticGains(xyz: vec3f, luminance: f32, m: f32, coneHalf: vec2f) -> vec3f {
  if (xyz.y <= 0.0) { return vec3f(1.0); }
  let white = xyz / xyz.y;
  let cones = 1.0 - (1.0 - m) * (1.0 - coneChroma(luminance, white, coneHalf));
  let degree = clamp(1.0 - exp((-0.2 * luminance - 42.0) / 92.0) / 3.6, 0.0, 1.0) * cones;
  return degree * cat02(vec3f(0.95047, 1.0, 1.08883)) / max(cat02(white), vec3f(1e-6)) + (1.0 - degree);
}

/**
 * The parts of chromatic adaptation and their half-lives, Rinner & Gegenfurtner (2000), doi:10.1016/S0042-6989(00)00050-X:
 * about 60 % of the change of appearance is there at once, an interaction with the surroundings (here constant: the share
 * of the surroundings on the retina scales it); the rest is the retina's own at each place of it, a fast and a slow part of
 * equal size, 67 ms and 19.6 s.
 */
const AT_ONCE: f32 = 0.6;
const FAST: f32 = 0.2;
const SLOW: f32 = 0.2;
const FAST_HALF_LIFE: f32 = 0.067;
const SLOW_HALF_LIFE: f32 = 19.6;
