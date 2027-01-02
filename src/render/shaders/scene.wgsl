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
  earthshine: S16,      // effective irradiance at the Moon from the Earth (earthshine.ts), W m^-2 nm^-1
  zodiacal: S16,        // spectral radiance of 1 S10 of zodiacal light
  enuToGalactic: mat3x3f,
  enuToEcliptic: mat3x3f,
  enuToMoon: mat3x3f,
  sunEclipticLongitude: f32, flags: u32, fieldCount: u32, screenCount: u32,
  landscape: vec4f,     // top elevation of the texture (rad), azimuth of its column 0 (rad), horizon bins, enabled
  // The discs of the Sun and the Moon as the picture has them (src/render/state.ts DrawnDisc): the radius, the lift, and the
  // elevation sine to which the air before a pixel refers (airBefore).
  horizon: vec4f,       // horizon sine, the Moon's airBefore, Milky Way scale, sine of the lowest ray to space
  moonToSun: vec4f,     // xyz: Moon toward Sun, ENU. w: radius of its drawn disc
  galacticBeta: vec3f,
  moonLift: f32,
  undrawn: vec4f,       // the share of each level of the survey whose stars are not drawn (src/render/starlight.ts)
  undrawnFaint: f32,    // that of the stars that the survey lacks
  sunRadius: f32,
  sunLift: f32,
  sunAir: f32,
};
@group(1) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(1) var skyMapTex: texture_2d<f32>;
@group(1) @binding(2) var milkyWay: texture_2d<f32>;
@group(1) @binding(3) var moonAlbedo: texture_2d<f32>;               // src/render/moonMap.ts
@group(1) @binding(4) var refractionTex: texture_2d<f32>;
@group(1) @binding(5) var<storage, read> adaptation: array<vec4f, 8>;  // adapt.wgsl, as vec4: [3].y is state[13]
@group(1) @binding(6) var mipSampler: sampler;
@group(1) @binding(7) var zodiacalMap: texture_2d<f32>;              // log₂ S10, Leinert et al. table 16
@group(1) @binding(8) var landscapeTex: texture_2d<f32>;             // src/render/landscape.ts: sRGB albedo, coverage
@group(1) @binding(9) var landscapeSampler: sampler;
@group(1) @binding(10) var<storage, read> horizon: array<f32>;       // src/render/landscape.ts
struct Field { axis: vec2f, z: f32, stepSize: f32, side: u32, start: u32, unit: f32, spectrum: S16 }; // unit: src/render/scene.ts
struct Screen { centre: vec3f, radius: f32, count: u32, start: u32, spectrum: S16 };
@group(1) @binding(11) var<storage, read> fields: array<Field>;
@group(1) @binding(12) var<storage, read> screens: array<Screen>;
@group(1) @binding(13) var<storage, read> samples: array<f32>;
@group(1) @binding(14) var transferTex: texture_2d<f32>;             // light from beyond the air, below
@group(1) @binding(15) var transferOut: texture_storage_2d<rgba16float, write>;
@group(1) @binding(16) var refractionMap: texture_2d<f32>;           // refractionMap in src/physics/refraction.ts
// The Earth's shadow on the Moon, read only under FLAG_ECLIPSE (src/render/state.ts moonShadow): the Earth, the Sun and
// the pole on the Moon's axes (km) with the Earth's radii, the Sun's and the Moon's; then S_b at SHADOW_NODES values of d.
// Then the law of the surface over Lommel–Seeliger at the Moon's phase, and for light from the observer's direction
// (src/physics/lunarSurface.ts).
struct MoonTables { shadow: array<vec4f, 516>, surface: array<vec4f, 136>, facing: array<vec4f, 5> };
@group(1) @binding(17) var<storage, read> moonTables: MoonTables;
@group(1) @binding(18) var levelLight: texture_2d<f32>;              // S10 of the survey's levels from V 6 on (src/render/starlight.ts)

/**
 * Whether these pixels may see a field or a screen, and whether the Sun's disc or the Moon's (src/render/scene.ts draws
 * each in a rectangle). Without them the pipeline has none of their spectral code, whose registers every pixel would
 * otherwise pay for.
 */
override DETAIL: bool = true;
override DISCS: bool = true;

const FLAG_TERRAIN = 1u;
const FLAG_MILKY_WAY = 2u;
const FLAG_REFRACTION = 4u;
const FLAG_ECLIPSE = 8u;
const SHADOW_NODES = 128u;
const SURFACE_LONGITUDES = 32u;
const SURFACE_LATITUDES = 17u;
const SURFACE_FACING = 17u;
// #if DEV
/** Debug: write only the analytic coverage of the discs (R Moon, G Sun), for checks/angular.mts. */
const FLAG_GEOMETRY = 16u;
// #endif
const S10_RADIANCE = 1.192e-11; // W m^-2 sr^-1 nm^-1 of one V = 10 star per square degree, at 550 nm
const CIE_Y_SUM = 106.8564;
const S10_LUMINANCE = 683.0 * S10_RADIANCE * CIE_Y_SUM; // cd/m²
/**
 * Air this bright, cd/m², drowns the zodiacal light and the Milky Way: 9,000 S10, the most in the table 15° from the Sun, are
 * 0.008 cd/m², under a fiftieth of the step to which the target rounds it. It cost the scene a twelfth of its time by day.
 */
const DROWNING = 1000.0;

// ---------------------------------------------------------------- projection
/** Pixel → view direction. Family r = k·tan(θ/k): k = 1 rectilinear, k = 2 stereographic. */
fn viewDirection(pixel: vec2f) -> vec3f {
  let ndc = vec2f(pixel.x / frame.resolution.x * 2.0 - 1.0, 1.0 - pixel.y / frame.resolution.y * 2.0);
  let p = vec2f(ndc.x * frame.aspect, ndc.y) * frame.rhoEdge;
  return projectionRay(p, frame.projK, frame.forward, frame.right, frame.up);
}

// ---------------------------------------------------------------- refraction
/** The direction outside the air of a ray seen at `dir`; s = horizonScale(dir.z). */
fn outsideAir(dir: vec3f, s: f32) -> vec3f {
  if ((frame.flags & FLAG_REFRACTION) == 0u) { return dir; }
  let d = atElevation(refractionMap, s).xy;
  return vec3f(dir.xy + dir.xy * d.y, dir.z + d.x);
}
/** Refraction (rad) at the reference band for an apparent elevation. */
fn refraction(e: f32) -> f32 {
  if ((frame.flags & FLAG_REFRACTION) == 0u) { return 0.0; }
  return bending(refractionTex, e, 0u);
}

// ---------------------------------------------------------------- sky map
fn skyMap(dir: vec3f, e: f32) -> vec4f {
  let size = vec2f(textureDimensions(skyMapTex));
  var az = atan2(dir.x, dir.y);
  if (az < 0.0) { az += 2.0 * PI; }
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

// ---------------------------------------------------------------- through the air
// What the eye receives of a spectrum from beyond the air depends on the elevation of the ray alone, and the spectra
// behind every pixel are few: zodiacal light, the fields' lines, and the Galaxy's black bodies, one parameter. Their
// XYZV after the air is tabulated once per place, and a pixel needs no band. Columns: horizonScale. Rows: zodiacal
// light, TEMPERATURES black bodies evenly spaced in 10⁴ K / T, then the fields. Each row has luminance 1 without air,
// so that half floats hold it; the number of rows is a power of two, so that the centre of a row is exact in the
// sampler. Discs and screens still go through all 16 bands.
const TRANSFER_WIDTH = 4096.0;
const TEMPERATURES = 48u;
const MIRED = vec2f(1.0 / 1.2, 4.0); // 10⁴ K / T at 12000 K and 2500 K

@compute @workgroup_size(8, 8)
fn skyTransfer(@builtin(global_invocation_id) id: vec3u) {
  let s = mix(-TABLE_BELOW, 1.0, f32(id.x) / (TRANSFER_WIDTH - 1.0));
  var light = s16(0.0);
  if (id.y == 0u) {
    light = sScale(frame.zodiacal, 1.0 / S10_LUMINANCE);
  } else if (id.y <= TEMPERATURES) {
    let planck = planckS16(1e4 / mix(MIRED.x, MIRED.y, f32(id.y - 1u) / f32(TEMPERATURES - 1u)));
    light = sScale(planck, 1.0 / (683.0 * sDot(planck, atmo.cieY)));
  } else if (id.y - TEMPERATURES <= arrayLength(&fields)) {
    let field = fields[id.y - TEMPERATURES - 1u];
    light = sScale(field.spectrum, 1.0 / max(field.unit, 1e-30));
  }
  textureStore(transferOut, id.xy, toXYZV(sMul(seenThrough(s), light), atmo));
}

fn transferred(s: f32, row: f32) -> vec4f {
  let size = vec2f(textureDimensions(transferTex));
  return textureSampleLevel(transferTex, linearSampler,
    vec2f(texFromUnit((s + TABLE_BELOW) / (1.0 + TABLE_BELOW), size.x), (row + 0.5) / size.y), 0.0);
}

// ---------------------------------------------------------------- the landscape
// A photograph of the ground (src/render/landscape.ts): albedo and coverage per direction, equal-angle, u from north
// toward east, v from the texture's top elevation down to the nadir. Lit by the adapt pass: the radiance of a unit
// albedo in each of r, g, b (adaptation[16..27]). Seen without the air between the eye and the ground.
struct Ground { xyzv: vec4f, cover: f32 };
fn landscape(dir: vec3f, ddx: vec3f, ddy: vec3f) -> Ground {
  // Above the texture's top edge nothing is covered.
  if (dir.z > sin(frame.landscape.x) + 2.0 * frame.pixelAngle) { return Ground(vec4f(0.0), 0.0); }
  let bins = u32(frame.landscape.z);
  var az = atan2(dir.x, dir.y);
  if (az < 0.0) { az += 2.0 * PI; }
  // Above the highest covered elevation of this azimuth and its neighbours, by more than the filter footprint: sky.
  if (dir.z > horizon[bins + min(u32(az / (2.0 * PI) * f32(bins)), bins - 1u)] + 2.0 * frame.pixelAngle) {
    return Ground(vec4f(0.0), 0.0);
  }
  let span = frame.landscape.x + 0.5 * PI;
  let uv = vec2f((az - frame.landscape.y) / (2.0 * PI), (frame.landscape.x - asin(clamp(dir.z, -1.0, 1.0))) / span);
  // Texture gradients from the screen gradients of the direction: no seam at north, right in any projection.
  let h2 = max(dot(dir.xy, dir.xy), 1e-12);
  let dAz = vec2f(dir.y * ddx.x - dir.x * ddx.y, dir.y * ddy.x - dir.x * ddy.y) / h2;
  let dE = vec2f(ddx.z, ddy.z) * inverseSqrt(h2);
  let texel = textureSampleGrad(landscapeTex, landscapeSampler, uv,
    vec2f(dAz.x / (2.0 * PI), -dE.x / span), vec2f(dAz.y / (2.0 * PI), -dE.y / span));
  let xyzv = adaptation[4] * texel.r + adaptation[5] * texel.g + adaptation[6] * texel.b;
  return Ground(xyzv, texel.a);
}

// ---------------------------------------------------------------- beyond the atmosphere
// Integral of a unit-area triangular reconstruction kernel from -∞ to x.
fn tentIntegral(x: f32) -> f32 {
  let a = max(0.0, 1.0 - abs(x));
  return select(0.5 * a * a, 1.0 - 0.5 * a * a, x > 0.0);
}

fn fieldMean(field: Field, p: vec2f, width: f32) -> f32 {
  let lo = p - 0.5 * width;
  let hi = p + 0.5 * width;
  let first = max(vec2i(0), vec2i(floor(lo)));
  let last = min(vec2i(i32(field.side)), vec2i(ceil(hi)) + 1);
  var sum = 0.0;
  for (var y = first.y; y < last.y; y++) {
    let wy = tentIntegral(hi.y - f32(y)) - tentIntegral(lo.y - f32(y));
    for (var x = first.x; x < last.x; x++) {
      let wx = tentIntegral(hi.x - f32(x)) - tentIntegral(lo.x - f32(x));
      sum += wx * wy * samples[field.start + u32(y) * field.side + u32(x)];
    }
  }
  return sum / (width * width);
}

fn galacticDirection(dir: vec3f) -> vec3f {
  // Undo observer aberration before sampling fixed ICRS surveys. The omitted O(β²)
  // term is below 0.003 arcsec at Earth's orbital velocity.
  return normalize(frame.enuToGalactic * dir - frame.galacticBeta);
}

fn fieldPixel(field: Field, g: vec3f) -> vec2f {
  // Local longitude from sin(Δl). The device atan2 can miss by several arcseconds.
  let s = dot(g.xy, vec2f(-field.axis.y, field.axis.x)) * inverseSqrt(dot(g.xy, g.xy));
  let offset = vec2f(s * (1.0 + s*s/6.0), g.z - field.z);
  return offset / field.stepSize + 0.5 * (f32(field.side) - 1.0);
}

/** XYZV of the emission fields through the air; s = horizonScale of the ray. */
fn fieldLight(g: vec3f, pitch: f32, s: f32) -> vec4f {
  var light = vec4f(0.0);
  for (var i = 0u; DETAIL && i < frame.fieldCount; i++) {
    let field = fields[i];
    let limit = 0.5 * ((f32(field.side) + 1.0) * field.stepSize + pitch);
    if (abs(g.z - field.z) > limit || dot(g.xy, field.axis) <= 0.0) { continue; }
    let p = fieldPixel(field, g);
    if (abs(p.x - 0.5 * (f32(field.side) - 1.0)) > limit / field.stepSize) { continue; }
    light += field.unit * fieldMean(field, p, pitch / field.stepSize) * transferred(s, f32(TEMPERATURES + 1u + i));
  }
  return light;
}

/** The area that a circle of radius r about the origin has within the rectangle from lo to hi. */
fn circleInRectangle(r: f32, lo: vec2f, hi: vec2f) -> f32 {
  // From the axes to each corner of the rectangle, odd in x and in y: a rectangle within the circle, or the quarter
  // of the circle less what is past either edge.
  let edge = vec4f(hi.x, lo.x, hi.y, lo.y);
  let m = min(abs(edge), vec4f(r));
  let under = 0.5 * (m * sqrt(r * r - m * m) + r * r * asin(m / r));
  let x = m.xyxy;
  let y = m.zzww;
  let part = select(under.xyxy + under.zzww - 0.25 * PI * r * r, x * y, x * x + y * y <= vec4f(r * r));
  return dot(part * sign(edge.xyxy) * sign(edge.zzww), vec4f(1.0, -1.0, -1.0, 1.0));
}

/** What the screen takes of unit light, t intervals of its profile from the centre. */
fn screenDeficit(screen: Screen, t: f32) -> S16 {
  let i = u32(t);
  let j = screen.start + i;
  let weight = mix(samples[j], samples[j + 1u], t - f32(i));
  let transmission = sExpNeg(sScale(screen.spectrum, weight));
  return sAdd(s16(1.0), sScale(transmission, -1.0));
}

// Mean spectral deficit in a pixel, over its intersection with the screen's bounding square. A grid where few points
// are enough. Else the pixel holds much of the screen, up to all of it, and a grid would take 48 × 48 points in that
// one pixel, for which the whole pass would wait. There the deficit is summed over rings, each with the area that the
// pixel has of it.
const RINGS = 4u; // per interval of the profile
fn screenLoss(screen: Screen, offset: vec2f, pitch: vec2f) -> S16 {
  let radius = screen.radius;
  let lo = max(offset - 0.5 * pitch, vec2f(-radius));
  let hi = min(offset + 0.5 * pitch, vec2f(radius));
  if (any(hi <= lo)) { return s16(0.0); }
  let span = hi - lo;
  let n = max(vec2u(1u), vec2u(ceil(24.0 * span / radius)));
  let stepSize = span / vec2f(n);
  var sum = s16(0.0);
  if (n.x * n.y > 64u) {
    let rings = RINGS * (screen.count - 1u);
    let width = radius / f32(rings);
    let nearest = length(max(max(lo, -hi), vec2f(0.0)));
    var inner = 0.0;
    for (var k = u32(nearest / width); k < rings; k++) {
      let outer = circleInRectangle(f32(k + 1u) * width, lo, hi);
      sum = sAdd(sum, sScale(screenDeficit(screen, (f32(k) + 0.5) / f32(RINGS)), outer - inner));
      inner = outer;
    }
    return sScale(sum, 1.0 / (pitch.x * pitch.y));
  }
  for (var y = 0u; y < n.y; y++) {
    for (var x = 0u; x < n.x; x++) {
      let p = lo + (vec2f(f32(x), f32(y)) + 0.5) * stepSize;
      let t = f32(screen.count - 1u) * length(p) / radius;
      if (t >= f32(screen.count - 1u)) { continue; }
      sum = sAdd(sum, screenDeficit(screen, t));
    }
  }
  return sScale(sum, (stepSize.x * stepSize.y) / (pitch.x * pitch.y));
}

/** 10⁴ K / T of the light of the survey's levels (LEVEL_LIGHT in src/render/milkyWayMap.ts). */
const LEVEL_MIRED = vec4f(1.77, 1.82, 1.85, 1.99);
/** Black bodies through the air: x, their luminance in S10, y, that times their mean 10⁴ K / T. */
fn blackBodies(light: vec2f, s: f32) -> vec4f {
  if (light.x <= 0.0) { return vec4f(0.0); }
  let mired = clamp(light.y / light.x, MIRED.x, MIRED.y);
  let row = 1.0 + (mired - MIRED.x) / (MIRED.y - MIRED.x) * f32(TEMPERATURES - 1u);
  return light.x * S10_LUMINANCE * transferred(s, row);
}

/** XYZV of all the starlight that is not drawn as points, through the air; s = horizonScale of the ray. */
fn milkyWayLight(g: vec3f, trueDir: vec3f, dx: vec3f, dy: vec3f, s: f32) -> vec4f {
  let l = atan2(g.y, g.x);
  let b = asin(clamp(g.z, -1.0, 1.0));
  let uv = vec2f(fract(0.5 - l / (2.0 * PI)), 0.5 - b / PI);
  // r: surface brightness in S10(V); g: that × 10⁴ K / T, so mip averaging stays exact.
  var texel = textureSampleLevel(milkyWay, mipSampler, uv, log2(max(1.0, frame.pixelAngle / (PI / f32(textureDimensions(milkyWay).y)))));
  let levels = frame.undrawn * textureSampleLevel(levelLight, mipSampler, uv, 0.0);
  let near = frame.horizon.z * vec2f(dot(levels, vec4f(1.0)), dot(levels, LEVEL_MIRED));
  // Resolve structure below the Gaia map resolution. Estimate the incident field from a
  // coarser neighbourhood. Catalogue magnitudes already include interstellar extinction.
  var transmission = s16(1.0);
  var screened = false;
  for (var i = 0u; DETAIL && i < frame.screenCount; i++) {
    let screen = screens[i];
    let delta = g - screen.centre;
    let radius = screen.radius;
    let reach = radius + frame.pixelAngle;
    if (dot(delta, delta) >= reach * reach) { continue; }
    texel = mix(texel, textureSampleLevel(milkyWay, mipSampler, uv, 2.0),
                1.0 - smoothstep(0.8 * radius, radius, length(delta)));
    let d = transpose(frame.enuToGalactic) * delta;
    let ex = normalize(dx);
    let ey = normalize(cross(trueDir, ex));
    let loss = screenLoss(screen, vec2f(dot(d, ex), dot(d, ey)), vec2f(length(dx), abs(dot(dy, ey))));
    transmission = sMul(transmission, sMax(sAdd(s16(1.0), sScale(loss, -1.0)), 0.0));
    screened = true;
  }
  let far = frame.horizon.z * frame.undrawnFaint * texel.rg;
  if (screened && far.x > 0.0) {
    // The stars of the survey are drawn over a dark cloud as they are, and so is their light.
    let planck = planckS16(1e4 * far.x / far.y);
    let light = sScale(planck, far.x * S10_RADIANCE * CIE_Y_SUM / sDot(planck, atmo.cieY));
    return toXYZV(sMul(sMul(light, transmission), seenThrough(s)), atmo) + blackBodies(near, s);
  }
  return blackBodies(far + near, s);
}

/** Map ecliptic angles to the 5° and 15° intervals of the measured grid. */
fn zodiacalS10(trueDir: vec3f) -> f32 {
  let e = frame.enuToEcliptic * trueDir;
  let dl = abs(atan2(e.y, e.x) - frame.sunEclipticLongitude);
  let angles = degrees(vec2f(abs(asin(clamp(e.z, -1.0, 1.0))), min(dl, 2.0 * PI - dl)));
  let boundary = vec2f(30.0, 45.0);
  let p = min(angles, boundary) / 5.0 + max(angles - boundary, vec2f(0.0)) / 15.0;
  return exp2(textureSampleLevel(zodiacalMap, linearSampler, (p + 0.5) / vec2f(textureDimensions(zodiacalMap)), 0.0).x);
}


/**
 * A body seen from the eye is a cap on the sphere of directions: every ray within α = asin(R/d) of its centre. This
 * is its whole geometry, with no FOV, resolution or projection in it; the camera only chooses which rays to trace.
 * The edge is antialiased over one pixel angle (coverage ½ exactly on the cap's boundary).
 */
fn discCoverage(dir: vec3f, centre: vec3f, alpha: f32) -> f32 {
  return clamp((alpha - angularOffset(dir, centre)) / frame.pixelAngle + 0.5, 0.0, 1.0);
}

/**
 * The line of sight without the air to where a disc of the picture has its pixel on the body: the disc may stand higher.
 */
fn lowered(dir: vec3f, seen: vec3f, bend: f32, lift: f32) -> vec3f {
  if (lift == 0.0) { return seen; }
  return tiltUp(dir, -bend - lift);
}
/**
 * The light of a disc comes through the air before the body, half a degree of it, also when the disc spans several degrees in a
 * wide view: as far from the body's middle as the pixel is from the middle of the disc, in its own measure.
 */
fn airBefore(z: f32, middle: f32, physical: f32, drawn: f32) -> S16 {
  return seenThrough(horizonScale(select(z, mix(middle, z, physical / drawn), drawn > physical)));
}

/** The solar disc: Eddington–Barbier limb darkening per band, each band's edge at its own refraction. */
fn sunDisc(dir: vec3f, trueDir: vec3f, bend: f32) -> S16 {
  let alpha = frame.sunRadius;
  let x = clamp(angularOffset(trueDir, frame.sun.direction) / alpha, 0.0, 1.0);
  let mu = sqrt(max(0.0, 1.0 - x * x));
  let projected = sin(frame.sun.angularRadius);
  var out: array<f32, 16>;
  for (var b = 0u; b < 16u; b++) {
    let coverage = discCoverage(tiltUp(dir, -bend * sBand(atmo.dispersion, b) - frame.sunLift), frame.sun.direction, alpha);
    if (coverage <= 0.0) { out[b] = 0.0; continue; }
    let limb = expm1Ratio(14387768.8 / (bandCentre(b) * 5772.0), mu);
    out[b] = coverage * sBand(frame.sun.irradiance, b) / (PI * projected * projected) * limb / sBand(frame.sunLimbMean, b);
  }
  return S16(vec4f(out[0], out[1], out[2], out[3]), vec4f(out[4], out[5], out[6], out[7]), vec4f(out[8], out[9], out[10], out[11]), vec4f(out[12], out[13], out[14], out[15]));
}
/** I(μ)/I(1) = B(T(τ=μ))/B(T(τ=1)) in a grey Eddington atmosphere, T⁴ = ¾ Teff⁴ (τ + ⅔). */
fn expm1Ratio(k: f32, mu: f32) -> f32 {
  let x1 = k / pow(0.75 * (1.0 + 2.0 / 3.0), 0.25);
  let xm = k / pow(0.75 * (max(mu, 0.0) + 2.0 / 3.0), 0.25);
  return (exp(x1) - 1.0) / (exp(xm) - 1.0);
}

fn surfaceNode(i: u32, j: u32) -> f32 {
  let k = i * SURFACE_LATITUDES + j;
  return moonTables.surface[k >> 2u][k & 3u];
}
/**
 * The law of the lunar surface over Lommel–Seeliger at a lit place of the disc: x toward the Sun, y across, z to the
 * observer, in radii; g is the phase. The disc's integral reads the same table (src/physics/moon.ts).
 */
fn surfaceLaw(x: f32, y: f32, z: f32, g: f32) -> f32 {
  let u = clamp((atan2(x, max(z, 1e-6)) + 0.5 * PI - g) / (PI - g), 0.0, 1.0) * f32(SURFACE_LONGITUDES - 1u);
  let v = clamp(asin(min(abs(y), 1.0)) / (0.5 * PI), 0.0, 1.0) * f32(SURFACE_LATITUDES - 1u);
  let i = min(u32(u), SURFACE_LONGITUDES - 2u);
  let j = min(u32(v), SURFACE_LATITUDES - 2u);
  let t = v - f32(j);
  return mix(mix(surfaceNode(i, j), surfaceNode(i, j + 1u), t), mix(surfaceNode(i + 1u, j), surfaceNode(i + 1u, j + 1u), t), u - f32(i));
}
/** The same for light from the observer's own direction. */
fn surfaceFacing(mu: f32) -> f32 {
  let u = acos(clamp(mu, 0.0, 1.0)) / (0.5 * PI) * f32(SURFACE_FACING - 1u);
  let i = min(u32(u), SURFACE_FACING - 2u);
  let k = i + 1u;
  return mix(moonTables.facing[i >> 2u][i & 3u], moonTables.facing[k >> 2u][k & 3u], u - f32(i));
}

// At low resolution a thin crescent can fall entirely between pixel centres. Clip each
// subpixel chord to the projected terminator before evaluating its illuminated portion.
fn lunarShading(q: vec3f, mu: f32, pixel: f32) -> f32 {
  let c = frame.moon.direction;
  let sun = frame.moonToSun.xyz;
  let mu0 = dot(q - c * mu, sun);
  let cosG = clamp(-dot(sun, c), -1.0, 1.0);
  let axis = cross(c, sun);
  let sinG = length(axis);
  if (sinG < 1e-6) { return select(0.0, 0.5 * surfaceFacing(mu), cosG > 0.0); }
  let g = atan2(sinG, cosG);
  let yAxis = axis / sinG;
  let x = dot(q, cross(yAxis, c));
  let y = dot(q, yAxis);
  if (pixel < 0.025 && min(abs(mu0), mu) * mu > pixel) {
    if (mu0 <= 0.0) { return 0.0; }
    return mu0 / max(mu + mu0, 1e-8) * surfaceLaw(x, y, mu, g);
  }
  let lo = max(-1.0, y - 0.5 * pixel);
  let hi = min(1.0, y + 0.5 * pixel);
  var area = 0.0;
  var lit = 0.0;
  for (var i = 0; i < 4; i++) {
    let v = mix(lo, hi, (f32(i) + 0.5) * 0.25);
    let r = sqrt(max(0.0, 1.0 - v * v));
    let left = max(-r, x - 0.5 * pixel);
    let right = min(r, x + 0.5 * pixel);
    area += max(0.0, right - left);
    let start = max(left, -cosG * r);
    if (start >= right) { continue; }
    let u = 0.5 * (start + right);
    let z = sqrt(max(0.0, r * r - u * u));
    let incidence = max(0.0, u * sinG + z * cosG);
    lit += (right - start) * incidence / max(incidence + z, 1e-8) * surfaceLaw(u, v, z, g);
  }
  return lit / max(area, 1e-8);
}

/**
 * The share S_b of sunlight the solid Earth leaves at a point of the Moon (moon.eclipseShadow), as src/physics/eclipse.ts
 * finds it: the angles at the point, the silhouette's radius toward the Sun, then the table in d = (separation − earth)
 * / sun at nodes d = −cos(π i / (N − 1)). `n` is the point's normal on the Moon's axes.
 */
fn eclipseShadow(n: vec3f) -> S16 {
  let p = n * moonTables.shadow[3].x;
  let e = moonTables.shadow[0].xyz - p;
  let s = moonTables.shadow[1].xyz - p;
  let le = length(e);
  let ls = length(s);
  let ue = e / le;
  let us = s / ls;
  let c = dot(ue, us);
  let w = us - c * ue;
  let wl = length(w);
  let separation = atan2(wl, c);
  // The silhouette: semi-axes A across the projected pole, √(A² cos² i + B² sin² i) along it.
  let a = moonTables.shadow[0].w;
  let b = moonTables.shadow[1].w;
  let pc = dot(moonTables.shadow[2].xyz, ue);
  let along = sqrt(a * a * pc * pc + b * b * (1.0 - pc * pc));
  let q = moonTables.shadow[2].xyz - pc * ue;
  let ql = length(q);
  var radius = a;
  if (wl > 1e-12 && ql > 1e-12) {
    let k = dot(w, q) / (wl * ql);
    radius = a * along / sqrt(a * a * k * k + along * along * (1.0 - k * k));
  }
  let d = (separation - asin(min(1.0, radius / le))) / asin(min(1.0, moonTables.shadow[2].w / ls));
  if (d >= 1.0) { return S16(vec4f(1.0), vec4f(1.0), vec4f(1.0), vec4f(1.0)); }
  if (d <= -1.0) { return S16(vec4f(0.0), vec4f(0.0), vec4f(0.0), vec4f(0.0)); }
  let u = acos(-d) / PI * f32(SHADOW_NODES - 1u);
  let i = min(u32(u), SHADOW_NODES - 2u);
  let f = u - f32(i);
  let lo = 4u + 4u * i;
  let hi = lo + 4u;
  return S16(mix(moonTables.shadow[lo], moonTables.shadow[hi], f), mix(moonTables.shadow[lo + 1u], moonTables.shadow[hi + 1u], f),
             mix(moonTables.shadow[lo + 2u], moonTables.shadow[hi + 2u], f), mix(moonTables.shadow[lo + 3u], moonTables.shadow[hi + 3u], f));
}

/**
 * The lunar disc. Orthographic coordinates in sine-angle units integrate normal irradiance over the disc.
 * Radiance = E_sun · k_sun · a · F · μ₀/(μ₀ + μ) + E_earth · k_earth · a · F / 2 (earthshine, seen from the light's own
 * direction). a is the map of the surface and F its law over Lommel–Seeliger; k_sun and k_earth make the disc integral equal the
 * ROLO disk-equivalent reflectance for the current phase and libration (src/physics/moon.ts).
 */
fn moonDisc(dir: vec3f, trueDir: vec3f, bend: f32) -> S16 {
  let alpha = frame.moonToSun.w;
  let c = frame.moon.direction;
  let radius = sin(alpha);
  let pixel = frame.pixelAngle / radius;
  let p = cross(c, cross(trueDir, c)) / radius;
  // The central ray may miss a partially covered pixel. Sample the nearest part of the limb.
  let q = p / max(1.0, length(p));
  let mu = sqrt(max(0.0, 1.0 - dot(q, q)));
  let body = frame.enuToMoon * (q - c * mu);
  let uv = vec2f(0.5 + atan2(body.y, body.x) / (2.0 * PI), 0.5 - asin(clamp(body.z, -1.0, 1.0)) / PI);
  let texels = f32(textureDimensions(moonAlbedo).x) * pixel / (2.0 * PI * max(mu, 0.25));
  // Magnification changes the footprint, never the surface radiance. The light
  // reaching the ground and sky is integrated over the physical disc on the CPU.
  let a = textureSampleLevel(moonAlbedo, mipSampler, uv, log2(max(1.0, texels))).r;
  let sunTerm = a * lunarShading(q, mu, pixel);
  let earthTerm = 0.5 * a * surfaceFacing(mu);
  // In fours: multiplied one at a time, by index, the bands made the whole scene pass 1.6–1.8 times as long
  // (spec/frame-cost.md).
  var sunlight = sMul(frame.sun.irradiance, frame.moonKSun);
  if ((frame.flags & FLAG_ECLIPSE) != 0u && sunTerm > 0.0) { sunlight = sMul(sunlight, eclipseShadow(body)); }
  let light = sAdd(sScale(sunlight, sunTerm), sScale(sMul(frame.earthshine, frame.moonKEarth), earthTerm));
  // Each band has a limb of its own only as far from the edge as dispersion shifts it, under 0.03 of the refraction.
  // Further in by half a pixel and the rounding of the angles, all of them cover the pixel wholly.
  if (alpha - angularOffset(trueDir, c) > 0.5 * frame.pixelAngle + 0.03 * bend + 1e-3 * alpha) { return light; }
  var cover: array<f32, 16>;
  for (var b = 0u; b < 16u; b++) {
    cover[b] = discCoverage(tiltUp(dir, -bend * sBand(atmo.dispersion, b) - frame.moonLift), c, alpha);
  }
  return sMul(S16(vec4f(cover[0], cover[1], cover[2], cover[3]), vec4f(cover[4], cover[5], cover[6], cover[7]),
                  vec4f(cover[8], cover[9], cover[10], cover[11]), vec4f(cover[12], cover[13], cover[14], cover[15])), light);
}

// ---------------------------------------------------------------- entry points
/** colour: XYZV × exposure. mask: the share of the pixel where the sky is seen. lunar: the Moon's disc, XYZV in cd/m². */
struct Observed { colour: vec4f, mask: f32, lunar: vec4f };
struct SceneOut { @location(0) colour: vec4f, @location(1) mask: f32 };
struct DetailOut { @location(0) colour: vec4f, @location(1) mask: f32, @location(2) lunar: vec4f };

@fragment
fn sceneFragment(@builtin(position) position: vec4f) -> SceneOut {
  let o = observe(position);
  return SceneOut(o.colour, o.mask);
}
@fragment
fn detailFragment(@builtin(position) position: vec4f) -> DetailOut {
  let o = observe(position);
  return DetailOut(o.colour, o.mask, o.lunar);
}

fn observe(position: vec4f) -> Observed {
  let dir = viewDirection(position.xy);
  // Screen derivatives need uniform control flow: take them before any branch.
  let ddx = dpdx(dir);
  let ddy = dpdy(dir);
  // #if DEV: ?geometry, the analytic coverage of the discs as they are, the Moon's and the Sun's, and as they are drawn, for
  // checks/angular.mts (tools/build/production.ts drops it)
  if ((frame.flags & FLAG_GEOMETRY) != 0u) {
    let d = tiltUp(dir, -refraction(asin(clamp(dir.z, -1.0, 1.0))));
    let moon = discCoverage(d, frame.moon.direction, frame.moon.angularRadius);
    let sun = discCoverage(d, frame.sun.direction, frame.sun.angularRadius);
    let shown = discCoverage(tiltUp(d, -frame.moonLift), frame.moon.direction, frame.moonToSun.w);
    let shownSun = discCoverage(tiltUp(d, -frame.sunLift), frame.sun.direction, frame.sunRadius);
    return Observed(vec4f(moon, sun, shown, shownSun), 1.0, vec4f(0.0));
  }
  // #endif
  var ground = Ground(vec4f(0.0), 0.0);
  if ((frame.flags & FLAG_TERRAIN) != 0u) { ground = landscape(dir, ddx, ddy); }
  var colour = vec4f(0.0);
  // #if DEV
  var emissionDelta = vec4f(0.0);
  // #endif
  var skyMask = 0.0;
  var lunarLight = vec4f(0.0);
  if (ground.cover < 1.0) {
    let elevation = asin(clamp(dir.z, -1.0, 1.0));
    colour = skyMap(dir, elevation);
    if (dir.z > frame.horizon.w) {
      let s = horizonScale(dir.z);
      let trueDir = outsideAir(dir, s);
      skyMask = 1.0;
      var bend = 0.0;
      var sunSeen = dir;
      var moonSeen = dir;
      var moon = false;
      if (DISCS) {
        // Each band of a disc scales the angle of refraction itself. Test against the unrefracted ray so the discs
        // remain intact even at a depressed horizon.
        bend = refraction(elevation);
        let seen = tiltUp(dir, -bend);
        sunSeen = lowered(dir, seen, bend, frame.sunLift);
        moonSeen = lowered(dir, seen, bend, frame.moonLift);
        moon = length(moonSeen - frame.moon.direction) < frame.moonToSun.w + 0.5 * frame.pixelAngle + 0.03 * bend;
        if (moon) { skyMask = 1.0 - discCoverage(moonSeen, frame.moon.direction, frame.moonToSun.w); }
      }
      // Where the Moon covers the pixel wholly, nothing from behind it arrives.
      if (!DISCS || skyMask > 0.0) {
        let faint = colour.y < DROWNING;
        var space = vec4f(0.0);
        if (faint) { space = zodiacalS10(trueDir) * S10_LUMINANCE * transferred(s, 0.0); }
        let galactic = galacticDirection(trueDir);
        var emission = fieldLight(galactic, sqrt(length(cross(ddx, ddy))), s);
        // #if DEV
        // Factor A − B before adding the common continuum to avoid cancellation in half precision.
        if ((frame.flags & 96u) != 0u) {
          emissionDelta = emission;
          emission = vec4f(0.0);
        }
        // #endif
        space += emission;
        if (faint && (frame.flags & FLAG_MILKY_WAY) != 0u) { space += milkyWayLight(galactic, trueDir, ddx, ddy, s); }
        if (DISCS && length(sunSeen - frame.sun.direction) < frame.sunRadius + 0.5 * frame.pixelAngle + 0.03 * bend) {
          let air = airBefore(dir.z, frame.sunAir, frame.sun.angularRadius, frame.sunRadius);
          space += toXYZV(sMul(air, sunDisc(dir, sunSeen, bend)), atmo);
        }
        colour += space * skyMask;
      }
      if (moon) {
        let air = airBefore(dir.z, frame.horizon.y, frame.moon.angularRadius, frame.moonToSun.w);
        lunarLight = toXYZV(sMul(air, moonDisc(dir, moonSeen, bend)), atmo);
      }
    }
  }
  // The ground in front of the sky, by its coverage of the pixel.
  colour = mix(colour, ground.xyzv, ground.cover);
  skyMask *= 1.0 - ground.cover;
  // #if DEV
  if ((frame.flags & 64u) != 0u) { colour = emissionDelta * skyMask; }
  // #endif
  lunarLight *= 1.0 - ground.cover;
  // Stored × the exposure in effect when the scene was rendered (adaptation[13]): the scene is cached across
  // frames, and the display rescales it as the eye's adaptation moves on.
  // Store reflected daylight separately in absolute units. Its displayed area
  // must not drive the exposure of the eyepiece or clip in the night sky's.
  return Observed(min(colour * adaptation[3].y, vec4f(65000.0)), skyMask, lunarLight);
}
