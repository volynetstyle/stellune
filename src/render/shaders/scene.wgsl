// The observed scene, one ray per pixel (requires common.wgsl, atmosphere.wgsl). Writes photopic XYZ and scotopic
// luminance (cd/m²) times the scene exposure (adaptation[13]) into an rgba16float target. Rendered only when
// something it shows has changed: the eye does not move, so the image is a function of direction and time.
struct Frame {
  right: vec3f, rhoEdge: f32,
  up: vec3f, projK: f32,
  forward: vec3f, aspect: f32,
  resolution: vec2f, pixelAngle: f32, time: f32,
  sun: Source,
  moon: Source,
  sunLimbMean: S16,
  moonKSun: S16,
  moonKEarth: S16,
  earthshine: S16,      // irradiance at the Moon from the Earth, W m^-2 nm^-1
  zodiacal: S16,        // spectral radiance of 1 S10 of zodiacal light
  dispersion: S16,      // refractivity relative to the reference band
  enuToGalactic: mat3x3f,
  enuToEcliptic: mat3x3f,
  enuToMoon: mat3x3f,
  sunEclipticLongitude: f32, eyeHeight: f32, siteAltitude: f32, flags: u32,
  cascades: vec4f,      // near half extent (m), far half extent (m), texels, effective Earth radius (m)
  horizon: vec4f,       // visible horizon (apparent elevation, rad), unused, Milky Way scale, unused
  moonToSun: vec4f,     // unit vector from the Moon toward the Sun, ENU
};
@group(1) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(1) var skyMapTex: texture_2d<f32>;
@group(1) @binding(2) var<storage, read> skySH: array<vec4f, 36>;
@group(1) @binding(3) var heights: texture_2d_array<f32>;
@group(1) @binding(4) var normals: texture_2d_array<f32>;
@group(1) @binding(5) var milkyWay: texture_2d<f32>;
@group(1) @binding(6) var moonAlbedo: texture_2d<f32>;
@group(1) @binding(7) var refractionTex: texture_2d<f32>;
@group(1) @binding(8) var<storage, read> adaptation: array<f32, 16>;
@group(1) @binding(9) var mipSampler: sampler;
@group(1) @binding(10) var aerialInscatter: texture_3d<f32>;  // skymap.wgsl `aerial`
@group(1) @binding(11) var aerialDepth: texture_3d<f32>;
@group(1) @binding(12) var panorama: texture_2d<f32>;        // terrain distance per direction (m), −1 for none
@group(2) @binding(0) var panoramaOut: texture_storage_2d<r32float, write>;

const FLAG_TERRAIN = 1u;
const FLAG_MILKY_WAY = 2u;
const FLAG_REFRACTION = 4u;
const FLAG_PANORAMA = 8u;
/** Debug: write only the analytic coverage of the discs (R Moon, G Sun), for checks/angular.mts. */
const FLAG_GEOMETRY = 16u;
const S10_RADIANCE = 1.192e-11; // W m^-2 sr^-1 nm^-1 of one V = 10 star per square degree, at 550 nm
const CIE_Y_SUM = 106.8564;

// ---------------------------------------------------------------- projection
/** Pixel → view direction. Family r = k·tan(θ/k): k = 1 rectilinear, k = 2 stereographic. */
fn viewDirection(pixel: vec2f) -> vec3f {
  let ndc = vec2f(pixel.x / frame.resolution.x * 2.0 - 1.0, 1.0 - pixel.y / frame.resolution.y * 2.0);
  let p = vec2f(ndc.x * frame.aspect, ndc.y) * frame.rhoEdge;
  return projectionRay(p, frame.projK, frame.forward, frame.right, frame.up);
}

// ---------------------------------------------------------------- refraction
fn refractionCoordinate(e: f32) -> f32 {
  let bottom = -6.0 * PI / 180.0;
  let top = 0.5 * PI;
  let x0 = sqrt(-bottom) / (sqrt(-bottom) + sqrt(top));
  let c = clamp(e, bottom, top);
  return select(x0 + (1.0 - x0) * sqrt(c / top), x0 - x0 * sqrt(c / bottom), c < 0.0);
}
/** Refraction (rad) at the reference band for an apparent elevation. */
fn refraction(e: f32) -> f32 {
  if ((frame.flags & FLAG_REFRACTION) == 0u) { return 0.0; }
  let n = f32(textureDimensions(refractionTex).x);
  let x = refractionCoordinate(e) * (n - 1.0);
  let i = min(u32(x), u32(n) - 2u);
  let f = x - f32(i);
  return mix(textureLoad(refractionTex, vec2u(i, 0u), 0).x, textureLoad(refractionTex, vec2u(i + 1u, 0u), 0).x, f);
}
/** The true (airless) direction of light arriving along `dir`, for a refraction scaled by `ratio`. */
fn trueDirection(dir: vec3f, ratio: f32) -> vec3f {
  let e = asin(clamp(dir.z, -1.0, 1.0));
  return tiltUp(dir, -refraction(e) * ratio);
}

// ---------------------------------------------------------------- sky map
fn skyMap(dir: vec3f) -> vec4f {
  let size = vec2f(textureDimensions(skyMapTex));
  var az = atan2(dir.x, dir.y);
  if (az < 0.0) { az += 2.0 * PI; }
  let e = asin(clamp(dir.z, -1.0, 1.0));
  let s = sign(e) * sqrt(abs(e) / (0.5 * PI));
  let uv = vec2f(az / (2.0 * PI), 0.5 * (1.0 - s));
  let x = uv * size - 0.5;
  let i = vec2i(floor(x));
  let f = x - vec2f(i);
  let w = i32(size.x);
  let y0 = clamp(i.y, 0, i32(size.y) - 1);
  let y1 = clamp(i.y + 1, 0, i32(size.y) - 1);
  let x0 = (i.x + w) % w;
  let x1 = (i.x + 1 + w) % w;
  return mix(mix(textureLoad(skyMapTex, vec2i(x0, y0), 0), textureLoad(skyMapTex, vec2i(x1, y0), 0), f.x),
             mix(textureLoad(skyMapTex, vec2i(x0, y1), 0), textureLoad(skyMapTex, vec2i(x1, y1), 0), f.x), f.y);
}

/** Sky irradiance on a surface with normal n, per band, from the L2 harmonics of the spectral sky. */
fn skyIrradiance(n: vec3f) -> S16 {
  let y = array<f32, 9>(
    0.282095 * PI,
    0.488603 * n.y * 2.094395, 0.488603 * n.z * 2.094395, 0.488603 * n.x * 2.094395,
    1.092548 * n.x * n.y * 0.785398, 1.092548 * n.y * n.z * 0.785398, 0.315392 * (3.0 * n.z * n.z - 1.0) * 0.785398,
    1.092548 * n.x * n.z * 0.785398, 0.546274 * (n.x * n.x - n.y * n.y) * 0.785398);
  var e = s16(0.0);
  for (var c = 0u; c < 9u; c++) {
    e = sAdd(e, sScale(S16(skySH[c * 4u], skySH[c * 4u + 1u], skySH[c * 4u + 2u], skySH[c * 4u + 3u]), y[c]));
  }
  return sMax(e, 0.0);
}

// ---------------------------------------------------------------- terrain
fn cascadeHeight(xy: vec2f, layer: u32) -> f32 {
  let half = frame.cascades[layer];
  let size = frame.cascades.z;
  let x = (xy + half) / (2.0 * half) * size - 0.5;
  let i = vec2i(floor(x));
  let f = x - vec2f(i);
  let m = i32(size) - 1;
  let a = textureLoad(heights, clamp(i, vec2i(0), vec2i(m)), layer, 0).x;
  let b = textureLoad(heights, clamp(i + vec2i(1, 0), vec2i(0), vec2i(m)), layer, 0).x;
  let c = textureLoad(heights, clamp(i + vec2i(0, 1), vec2i(0), vec2i(m)), layer, 0).x;
  let d = textureLoad(heights, clamp(i + vec2i(1, 1), vec2i(0), vec2i(m)), layer, 0).x;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
/** Terrain height below a horizontal position, minus the drop of the curved Earth seen through standard
 *  terrestrial refraction (effective radius in frame.cascades.w). */
fn terrainZ(xy: vec2f) -> f32 {
  let d = max(abs(xy.x), abs(xy.y));
  let near = frame.cascades.x;
  let far = frame.cascades.y;
  if (d >= far) { return -1e7; }
  var h: f32;
  if (d < near * 0.9) {
    h = cascadeHeight(xy, 0u);
  } else if (d < near) {
    h = mix(cascadeHeight(xy, 0u), cascadeHeight(xy, 1u), smoothstep(near * 0.9, near, d));
  } else {
    h = cascadeHeight(xy, 1u);
  }
  return h - dot(xy, xy) / (2.0 * frame.cascades.w);
}
fn terrainNormal(xy: vec2f) -> vec3f {
  let d = max(abs(xy.x), abs(xy.y));
  let layer = select(1u, 0u, d < frame.cascades.x * 0.95);
  let half = frame.cascades[layer];
  let uv = (xy + half) / (2.0 * half);
  return normalize(textureSampleLevel(normals, linearSampler, uv, layer, 0.0).xyz);
}

struct Hit { t: f32, hit: bool };
/**
 * First crossing of the ray with the landscape inside [tStart, tEnd]: relaxed height steps, never shorter than a
 * fortieth of the interval (the panorama brackets the hit, so the interval is short), then bisection.
 */
fn marchTerrain(origin: vec3f, dir: vec3f, tStart: f32, tEnd: f32) -> Hit {
  let minStep = max((tEnd - tStart) / 40.0, 0.01);
  var t = tStart;
  var tPrev = tStart;
  for (var i = 0u; i < 64u; i++) {
    let p = origin + dir * t;
    let dz = p.z - terrainZ(p.xy);
    if (dz < 0.0) {
      var lo = tPrev;
      var hi = t;
      for (var k = 0u; k < 12u; k++) {
        let mid = 0.5 * (lo + hi);
        let q = origin + dir * mid;
        if (q.z - terrainZ(q.xy) < 0.0) { hi = mid; } else { lo = mid; }
      }
      return Hit(hi, true);
    }
    if (t >= tEnd) { break; }
    tPrev = t;
    t = min(tEnd, t + max(minStep, dz * 0.45));
  }
  return Hit(0.0, false);
}
/** Soft visibility of a source of angular radius α from a surface point (penumbra by closest approach). */
fn terrainShadow(p: vec3f, l: vec3f, alpha: f32) -> f32 {
  if (l.z < -0.05) { return 0.0; }
  let width = max(alpha, 0.004);
  var visibility = 1.0;
  var t = 1.0;
  for (var i = 0u; i < 48u; i++) {
    let q = p + l * t;
    if (q.z > 6000.0) { break; }
    let dz = q.z - terrainZ(q.xy);
    visibility = min(visibility, dz / (t * width));
    if (visibility < -1.0) { break; }
    t *= 1.22;
    if (t > 60000.0) { break; }
  }
  return smoothstep(-1.0, 1.0, visibility);
}

// Spectral reflectance of the land cover, band centres 392.5 … 767.5 nm.
const GRASS = S16(vec4f(0.03, 0.035, 0.04, 0.045), vec4f(0.06, 0.10, 0.12, 0.10), vec4f(0.075, 0.065, 0.06, 0.07), vec4f(0.20, 0.40, 0.46, 0.48));
const FOREST = S16(vec4f(0.02, 0.022, 0.025, 0.028), vec4f(0.035, 0.05, 0.055, 0.045), vec4f(0.035, 0.03, 0.03, 0.035), vec4f(0.12, 0.26, 0.30, 0.31));
const ROCK = S16(vec4f(0.10, 0.11, 0.12, 0.13), vec4f(0.14, 0.15, 0.16, 0.17), vec4f(0.18, 0.19, 0.20, 0.21), vec4f(0.22, 0.23, 0.24, 0.25));
const SNOW = S16(vec4f(0.93, 0.94, 0.94, 0.94), vec4f(0.93, 0.93, 0.92, 0.91), vec4f(0.90, 0.89, 0.88, 0.87), vec4f(0.86, 0.84, 0.82, 0.80));
const SOIL = S16(vec4f(0.06, 0.07, 0.08, 0.09), vec4f(0.11, 0.13, 0.15, 0.17), vec4f(0.19, 0.21, 0.23, 0.25), vec4f(0.27, 0.29, 0.30, 0.31));

fn hash12(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(12.9898, 78.233))) * 43758.5453); }
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2f(1.0, 0.0)), u.x), mix(hash12(i + vec2f(0.0, 1.0)), hash12(i + vec2f(1.0, 1.0)), u.x), u.y);
}

/**
 * Detail of the ground below the height-field spacing, from 4 m clumps down to 5 cm, as value noise of world
 * position. Each octave fades out as it approaches the pixel footprint (anti-aliasing, not a change of the
 * surface). Returns (albedo variation, relief gradient x, y), each about [-0.5, 0.5].
 */
fn groundDetail(p: vec2f, footprint: f32) -> vec3f {
  var sum = vec3f(0.0);
  var wavelength = 4.0;
  var amplitude = 0.5;
  for (var i = 0u; i < 7u; i++) {
    let w = smoothstep(1.5 * footprint, 3.0 * footprint, wavelength);
    if (w <= 0.0) { break; }
    let q = p / wavelength + vec2f(f32(i) * 7.31, f32(i) * 3.17);
    // Relief heights scale with the wavelength, so slopes (d/dq of the noise) are alike at every scale.
    let v = vnoise(q);
    sum += vec3f(v - 0.5, 0.25 * (vnoise(q + vec2f(0.37, 0.0)) - v) / 0.37, 0.25 * (vnoise(q + vec2f(0.0, 0.37)) - v) / 0.37) * amplitude * w;
    wavelength *= 0.42;
    amplitude *= 0.75;
  }
  return sum;
}

fn landCover(p: vec3f, n: vec3f, detail: f32) -> S16 {
  let altitude = frame.siteAltitude * 1000.0 + p.z + dot(p.xy, p.xy) / (2.0 * frame.cascades.w);
  let slope = 1.0 - n.z;
  let patchiness = vnoise(p.xy / 180.0) * 0.6 + vnoise(p.xy / 23.0) * 0.4;
  let snowline = 2650.0 + (vnoise(p.xy / 900.0) - 0.5) * 500.0;
  let snow = smoothstep(snowline - 80.0, snowline + 80.0, altitude) * (1.0 - smoothstep(0.42, 0.62, slope));
  let rock = smoothstep(0.30, 0.48, slope + (patchiness - 0.5) * 0.15) * (1.0 - snow);
  let treeline = 1900.0 + (vnoise(p.xy / 700.0) - 0.5) * 300.0;
  let forest = smoothstep(0.45, 0.6, patchiness) * (1.0 - smoothstep(treeline - 60.0, treeline + 60.0, altitude)) * (1.0 - rock) * (1.0 - snow);
  let soil = smoothstep(0.2, 0.3, slope) * (1.0 - rock) * (1.0 - snow) * 0.5;
  let grass = max(0.0, 1.0 - snow - rock - forest - soil);
  // Grass and soil vary most at small scales (clumps, bare patches); rock and snow less.
  let fine = 1.0 + detail * (1.1 * (grass + forest + soil) + 0.5 * (rock + snow));
  return sScale(sAdd(sAdd(sAdd(sScale(GRASS, grass), sScale(FOREST, forest)), sAdd(sScale(ROCK, rock), sScale(SNOW, snow))), sScale(SOIL, soil)), fine);
}

fn shadeTerrain(dir: vec3f, t: f32) -> vec4f {
  let eye = vec3f(0.0, 0.0, frame.eyeHeight);
  let p = eye + dir * t;
  var n = terrainNormal(p.xy);
  // Ground-scale relief and albedo below the height-field spacing, a property of the place (world position).
  // The pixel footprint stretches along the view by 1/cos of the incidence.
  let footprint = t * frame.pixelAngle / max(abs(dot(n, dir)), 0.08);
  let detail = groundDetail(p.xy, footprint);
  n = normalize(n - vec3f(detail.yz * 0.6, 0.0));
  let albedo = landCover(p, n, detail.x);
  let hitPlanet = vec3f(p.xy / 1000.0, atmo.bottomRadius + frame.siteAltitude + p.z / 1000.0);
  let r = length(hitPlanet);
  let up = hitPlanet / r;
  var irradiance = skyIrradiance(n);
  for (var k = 0u; k < 2u; k++) {
    var src = frame.sun;
    if (k == 1u) { src = frame.moon; }
    let cosine = dot(n, src.direction);
    if (cosine <= 0.0) { continue; }
    let shadow = terrainShadow(p + n * 0.3, src.direction, src.angularRadius);
    if (shadow <= 0.0) { continue; }
    let beam = sourceBeam(r, dot(up, src.direction), src.angularRadius);
    irradiance = sAdd(irradiance, sScale(sMul(src.irradiance, beam), cosine * shadow));
  }
  let surface = sScale(sMul(albedo, irradiance), 1.0 / PI);
  let ap = aerialPerspective(dir, t / 1000.0);
  return ap.inscatter + toXYZV(sMul(ap.transmittance, surface), atmo);
}

// The aerial perspective volume (skymap.wgsl `aerial`): inscatter is rgba32float (manual trilinear), the optical
// depth is rgba16float with 4 band groups stacked in depth.
const AERIAL_SIZE = vec3f(128.0, 64.0, 32.0);
const AERIAL_MAX_KM = 160.0;
const AERIAL_TOP = 0.6;
struct Aerial { inscatter: vec4f, transmittance: S16 };
fn aerialPerspective(dir: vec3f, tKm: f32) -> Aerial {
  var az = atan2(dir.x, dir.y);
  if (az < 0.0) { az += 2.0 * PI; }
  let e = clamp(asin(clamp(dir.z, -1.0, 1.0)), -0.5 * PI, AERIAL_TOP);
  let s = select(sqrt(e / AERIAL_TOP), -sqrt(-e / (0.5 * PI)), e < 0.0);
  let x = vec2f(az / (2.0 * PI), 0.5 * (s + 1.0)) * AERIAL_SIZE.xy - 0.5;
  let w = sqrt(clamp(tKm / AERIAL_MAX_KM, 0.0, 1.0)) * AERIAL_SIZE.z - 1.0; // slice coordinate; −1 is the eye
  // Inscatter: manual trilinear, wrapping in azimuth; below slice 0 it fades to zero at the eye.
  let i = vec2i(floor(x));
  let f = x - vec2f(i);
  let wi = i32(floor(w));
  let wf = w - f32(wi);
  var inscatter = vec4f(0.0);
  for (var k = 0; k < 2; k++) {
    let slice = wi + k;
    let wk = select(1.0 - wf, wf, k == 1);
    if (slice < 0 || wk <= 0.0) { continue; }
    let z = min(slice, i32(AERIAL_SIZE.z) - 1);
    let x0 = (i.x + 128) % 128;
    let x1 = (i.x + 129) % 128;
    let y0 = clamp(i.y, 0, 63);
    let y1 = clamp(i.y + 1, 0, 63);
    let v = mix(mix(textureLoad(aerialInscatter, vec3i(x0, y0, z), 0), textureLoad(aerialInscatter, vec3i(x1, y0, z), 0), f.x),
                mix(textureLoad(aerialInscatter, vec3i(x0, y1, z), 0), textureLoad(aerialInscatter, vec3i(x1, y1, z), 0), f.x), f.y);
    inscatter += v * wk;
  }
  // Optical depth: hardware trilinear inside each band group; linear toward zero below slice 0.
  let uv = vec2f((x.x + 0.5) / AERIAL_SIZE.x, (x.y + 0.5) / AERIAL_SIZE.y);
  let zc = clamp(w, 0.0, AERIAL_SIZE.z - 1.0) + 0.5;
  let fade = clamp(w + 1.0, 0.0, 1.0);
  let depth = S16(
    textureSampleLevel(aerialDepth, linearSampler, vec3f(uv, zc / 128.0), 0.0),
    textureSampleLevel(aerialDepth, linearSampler, vec3f(uv, (zc + 32.0) / 128.0), 0.0),
    textureSampleLevel(aerialDepth, linearSampler, vec3f(uv, (zc + 64.0) / 128.0), 0.0),
    textureSampleLevel(aerialDepth, linearSampler, vec3f(uv, (zc + 96.0) / 128.0), 0.0));
  return Aerial(inscatter, sExpNeg(sScale(depth, fade)));
}

// ---------------------------------------------------------------- beyond the atmosphere
fn milkyWayRadiance(trueDir: vec3f) -> S16 {
  let g = frame.enuToGalactic * trueDir;
  let l = atan2(g.y, g.x);
  let b = asin(clamp(g.z, -1.0, 1.0));
  let uv = vec2f(fract(0.5 - l / (2.0 * PI)), 0.5 - b / PI);
  // r: surface brightness in S10(V); g: S10-weighted colour temperature / 10⁴ K, so mip averaging stays exact.
  let texel = textureSampleLevel(milkyWay, mipSampler, uv, log2(max(1.0, frame.pixelAngle / (PI / f32(textureDimensions(milkyWay).y)))));
  let s10 = texel.r * frame.horizon.z;
  if (s10 <= 0.0) { return s16(0.0); }
  let planck = planckS16(clamp(1e4 * texel.g / texel.r, 2500.0, 12000.0));
  return sScale(planck, s10 * S10_RADIANCE * CIE_Y_SUM / max(sDot(planck, atmo.cieY), 1e-30));
}

/** Zodiacal light in S10(V): an analytic fit to Leinert et al. (1998) table 17 in helio-ecliptic coordinates. */
fn zodiacalS10(trueDir: vec3f) -> f32 {
  let e = frame.enuToEcliptic * trueDir;
  var dl = abs(atan2(e.y, e.x) - frame.sunEclipticLongitude);
  if (dl > PI) { dl = 2.0 * PI - dl; }
  let beta = abs(asin(clamp(e.z, -1.0, 1.0)));
  let elongation = acos(clamp(cos(dl) * cos(beta), -1.0, 1.0));
  let epsDeg = max(elongation * 180.0 / PI, 2.0);
  let dlDeg = dl * 180.0 / PI;
  // On the ecliptic: steep rise toward the Sun, a minimum near 140°, and the gegenschein.
  let ecliptic = 3500.0 * pow(30.0 / epsDeg, 1.75) * select(1.0, exp(-(epsDeg - 90.0) / 60.0) + 0.42, epsDeg > 90.0)
    + 60.0 * exp(-pow((180.0 - dlDeg) / 9.0, 2.0));
  let pole = 70.0;
  let width = (10.0 + 25.0 * smoothstep(20.0, 160.0, dlDeg)) * PI / 180.0;
  return pole + max(ecliptic - pole, 0.0) * exp(-beta / width);
}


/**
 * A body seen from the eye is a cap on the sphere of directions: every ray within α = asin(R/d) of its centre. This
 * is its whole geometry, with no FOV, resolution or projection in it; the camera only chooses which rays to trace.
 * The edge is antialiased over one pixel angle (coverage ½ exactly on the cap's boundary).
 */
fn discCoverage(dir: vec3f, centre: vec3f, alpha: f32) -> f32 {
  return clamp((alpha - angularOffset(dir, centre)) / frame.pixelAngle + 0.5, 0.0, 1.0);
}

/** The solar disc: Eddington–Barbier limb darkening per band, each band's edge at its own refraction. */
fn sunDisc(dir: vec3f) -> S16 {
  let alpha = frame.sun.angularRadius;
  if (angularOffset(dir, frame.sun.direction) > alpha + 0.01) { return s16(0.0); }
  let apparentRef = trueDirection(dir, 1.0);
  let x = clamp(angularOffset(apparentRef, frame.sun.direction) / alpha, 0.0, 1.0);
  let mu = sqrt(max(0.0, 1.0 - x * x));
  var out: array<f32, 16>;
  for (var b = 0u; b < 16u; b++) {
    let coverage = discCoverage(trueDirection(dir, sBand(frame.dispersion, b)), frame.sun.direction, alpha);
    if (coverage <= 0.0) { out[b] = 0.0; continue; }
    let limb = expm1Ratio(14387768.8 / (bandCentre(b) * 5772.0), mu);
    out[b] = coverage * sBand(frame.sun.irradiance, b) / (PI * alpha * alpha) * limb / sBand(frame.sunLimbMean, b);
  }
  return S16(vec4f(out[0], out[1], out[2], out[3]), vec4f(out[4], out[5], out[6], out[7]), vec4f(out[8], out[9], out[10], out[11]), vec4f(out[12], out[13], out[14], out[15]));
}
/** I(μ)/I(1) = B(T(τ=μ))/B(T(τ=1)) in a grey Eddington atmosphere, T⁴ = ¾ Teff⁴ (τ + ⅔). */
fn expm1Ratio(k: f32, mu: f32) -> f32 {
  let x1 = k / pow(0.75 * (1.0 + 2.0 / 3.0), 0.25);
  let xm = k / pow(0.75 * (max(mu, 0.0) + 2.0 / 3.0), 0.25);
  return (exp(x1) - 1.0) / (exp(xm) - 1.0);
}

/**
 * The lunar disc. Orthographic coordinates in sine-angle units integrate normal irradiance exactly over the disc.
 * Radiance = E_sun · k_sun · a · μ₀/(μ₀ + μ) (Lommel–Seeliger) + E_earth · k_earth · a / 2 (earthshine, seen
 * from the light's own direction). a is the LRO albedo map; k_sun and k_earth make the disc integral equal the
 * ROLO disk-equivalent reflectance for the current phase and libration (src/physics/moon.ts).
 */
fn moonDisc(dir: vec3f) -> S16 {
  let alpha = frame.moon.angularRadius;
  let c = frame.moon.direction;
  if (angularOffset(dir, c) > alpha + 0.01) { return s16(0.0); }
  let apparentRef = trueDirection(dir, 1.0);
  let q = cross(c, cross(apparentRef, c)) / sin(alpha);
  let limb = 1.0 - dot(q, q);
  var sunTerm = 0.0;
  var earthTerm = 0.0;
  if (limb > 0.0) {
    let mu = sqrt(limb);
    let normal = q - c * mu;
    let body = frame.enuToMoon * normal;
    let uv = vec2f(0.5 + atan2(body.y, body.x) / (2.0 * PI), 0.5 - asin(clamp(body.z, -1.0, 1.0)) / PI);
    let texels = f32(textureDimensions(moonAlbedo).x) * frame.pixelAngle / (2.0 * PI * sin(alpha) * max(mu, 0.25));
    let rgb = textureSampleLevel(moonAlbedo, mipSampler, uv, log2(max(1.0, texels))).rgb;
    let a = dot(rgb, vec3f(0.2126, 0.7152, 0.0722));
    let mu0 = dot(normal, frame.moonToSun.xyz);
    if (mu0 > 0.0) { sunTerm = a * mu0 / (mu0 + mu); }
    earthTerm = 0.5 * a;
  }
  var out: array<f32, 16>;
  for (var b = 0u; b < 16u; b++) {
    let coverage = discCoverage(trueDirection(dir, sBand(frame.dispersion, b)), c, alpha);
    out[b] = coverage * (sBand(frame.sun.irradiance, b) * sBand(frame.moonKSun, b) * sunTerm
                       + sBand(frame.earthshine, b) * sBand(frame.moonKEarth, b) * earthTerm);
  }
  return S16(vec4f(out[0], out[1], out[2], out[3]), vec4f(out[4], out[5], out[6], out[7]), vec4f(out[8], out[9], out[10], out[11]), vec4f(out[12], out[13], out[14], out[15]));
}

// ---------------------------------------------------------------- terrain panorama
// The landscape seen from the eye is fixed for a site. Per azimuth column, one walk outward along the ground keeps the
// running maximum of the terrain's elevation angle; a ray of elevation e first meets the ground where that maximum
// reaches e. This gives the hit distance of every row of the column exactly, in one pass (a horizon scan). Rows use
// the sky-map parameterization, dense at the horizon. Stored: ray distance (m), or −1 where the ray reaches the sky.
fn panoramaElevation(y: f32, height: f32) -> f32 {
  let s = 1.0 - 2.0 * (y + 0.5) / height;
  return sign(s) * s * s * 0.5 * PI;
}

@compute @workgroup_size(64)
fn terrainPanorama(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(panoramaOut);
  if (id.x >= size.x) { return; }
  let az = (f32(id.x) + 0.5) / f32(size.x) * 2.0 * PI;
  let h = vec2f(sin(az), cos(az));
  let eye = frame.eyeHeight;
  var row = i32(size.y) - 1;          // the lowest ray not yet placed (rows run from the zenith down)
  var e = panoramaElevation(f32(row), f32(size.y));
  var dPrev = 0.0;
  var d = 0.25;
  loop {
    if (row < 0 || d > frame.cascades.y) { break; }
    let z = terrainZ(h * d);
    let a = atan2(z - eye, d);
    while (row >= 0 && e <= a) {
      // The crossing lies in (dPrev, d]; with the local height z it is at (z − eye) / tan e.
      var dHit = d;
      if (e < -1e-4) { dHit = clamp((z - eye) / tan(e), dPrev, d); }
      textureStore(panoramaOut, vec2u(id.x, u32(row)), vec4f(dHit / cos(e), 0.0, 0.0, 0.0));
      row -= 1;
      e = panoramaElevation(f32(row), f32(size.y));
    }
    dPrev = d;
    d += max(0.25, d * 0.0015);
  }
  for (; row >= 0; row -= 1) { textureStore(panoramaOut, vec2u(id.x, u32(row)), vec4f(-1.0, 0.0, 0.0, 0.0)); }
}

/** The march interval of a pixel from the four surrounding panorama rays; x < 0 when all of them reach the sky. */
fn panoramaBracket(dir: vec3f) -> vec2f {
  let size = vec2f(textureDimensions(panorama));
  var az = atan2(dir.x, dir.y);
  if (az < 0.0) { az += 2.0 * PI; }
  let e = asin(clamp(dir.z, -1.0, 1.0));
  let s = sign(e) * sqrt(abs(e) / (0.5 * PI));
  let x = vec2f(az / (2.0 * PI), 0.5 * (1.0 - s)) * size - 0.5;
  let i = vec2i(floor(x));
  let w = i32(size.x);
  let h = i32(size.y);
  var nearest = 1e30;
  var farthest = 0.0;
  for (var k = 0; k < 4; k++) {
    let p = vec2i((i.x + (k & 1) + w) % w, clamp(i.y + (k >> 1), 0, h - 1));
    let d = textureLoad(panorama, p, 0).x;
    if (d >= 0.0) { nearest = min(nearest, d); farthest = max(farthest, d); }
  }
  if (nearest >= 1e30) { return vec2f(-1.0, 0.0); }
  return vec2f(0.85 * nearest, min(1.3 * farthest + 30.0, frame.cascades.y * 1.5));
}

// ---------------------------------------------------------------- entry points
@vertex
fn fullscreen(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}

struct SceneOut { @location(0) colour: vec4f, @location(1) sky: vec4f };

@fragment
fn sceneFragment(@builtin(position) position: vec4f) -> SceneOut {
  let dir = viewDirection(position.xy);
  if ((frame.flags & FLAG_GEOMETRY) != 0u) {
    let d = trueDirection(dir, 1.0);
    let moon = discCoverage(d, frame.moon.direction, frame.moon.angularRadius);
    let sun = discCoverage(d, frame.sun.direction, frame.sun.angularRadius);
    return SceneOut(vec4f(moon, sun, 0.0, 1.0), vec4f(1.0));
  }
  var colour = vec4f(0.0);
  var ground = false;
  if ((frame.flags & FLAG_TERRAIN) != 0u) {
    var hit = Hit(0.0, false);
    if ((frame.flags & FLAG_PANORAMA) != 0u) {
      let bracket = panoramaBracket(dir);
      if (bracket.x >= 0.0) { hit = marchTerrain(vec3f(0.0, 0.0, frame.eyeHeight), dir, bracket.x, bracket.y); }
    }
    if (hit.hit) {
      colour = shadeTerrain(dir, hit.t);
      ground = true;
    }
  }
  if (!ground) {
    colour = skyMap(dir);
    let origin = vec3f(0.0, 0.0, atmo.observerRadius);
    if (atmosphereSegment(origin, dir).y < 0.5 && dir.z > frame.horizon.x - 0.02) {
      let viewT = transmittanceToTop(atmo.observerRadius, dir.z);
      let trueDir = trueDirection(dir, 1.0);
      var space = sScale(frame.zodiacal, zodiacalS10(trueDir));
      if ((frame.flags & FLAG_MILKY_WAY) != 0u) { space = sAdd(space, milkyWayRadiance(trueDir)); }
      space = sAdd(space, sunDisc(dir));
      space = sAdd(space, moonDisc(dir));
      colour += toXYZV(sMul(viewT, space), atmo);
    }
  }
  // Stored × the exposure in effect when the scene was rendered (adaptation[13]): the scene is cached across
  // frames, and the display rescales it as the eye's adaptation moves on.
  return SceneOut(min(colour * adaptation[13], vec4f(65000.0)), vec4f(select(1.0, 0.0, ground)));
}
