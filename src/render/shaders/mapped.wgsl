// A planet with a map of its surface (requires points.wgsl and surface.wgsl). The map holds what a place reflects and no
// light: the Sun, the phase, the darkening toward the limb and the shadows are made here, for the moment that is shown.
//
// surface.wgsl draws an even disc through the detector's profile, with its wings, whatever its size. What the map, the law of
// reflection and the rings change on it adds up to nothing in Y, so its wings are faint: it is gathered at 19 places
// around the pixel, which stand for the core of the same profile, and added. Most pixels need far fewer: where no edge of the globe,
// of a shadow or of the rings is within reach, seven places of the map do, and where there are only rings, the sums over them do
// without any (insideLight, ringsAlone).

/** src/render/planetMaps.ts. All directions are on the axes of the map, the third the pole. */
struct Mapped {
  toMap: mat3x3f,                  // from ENU
  sun: vec3f, flat: f32,           // toward the Sun; polar over equatorial radius
  law: vec4f,                      // of the law of reflection (src/physics/planetSurface.ts): 2k − 2 in Y, and what is added
                                   // to it in X, Z and V′
  globe: vec4f, rings: vec4f,      // shares of the flux to a unit of radiance and squared equatorial radius
  scotopic: vec3f, inner: f32,     // V′ of a place from its X, Y, Z; the edges of the rings, in radii
  outer: f32, texel: f32,          // radians across a texel of the map
};
@group(2) @binding(0) var<uniform> planet: Mapped;
@group(2) @binding(1) var pattern: texture_cube<f32>;
@group(2) @binding(2) var patternSampler: sampler;
// Summed over the distances from the axis out to each of them: X, Y, Z, V′ sent to the eye, and in the second row what is kept
// back on the way to the eye, from the Sun, and by both at one place.
@group(2) @binding(3) var ringSums: texture_2d<f32>;
override RINGS: bool = false;

/** Radii in pixels, or widths of the lit part, between which the even disc gives way to the mapped one. */
const SHOWS_FROM: f32 = 2.0;
const SHOWS_WHOLLY: f32 = 4.0;

// The profile, with the pixel, as rings of six places about its middle: the share of the light, the distance and the width
// that one place stands for, in units of its α with the pixel's own variance. From the encircled energy 1 − (1 + r²/α²)⁻²,
// cut at 0.12, 0.55 and 0.9; the second moment is kept. The last place of each is its share of six.
const MIDDLE = vec2f(0.12, 0.5);
const RINGS_AT = array<vec3f, 3>(vec3f(0.43 / 6.0, 0.493, 0.5), vec3f(0.35 / 6.0, 1.013, 0.95), vec3f(0.1 / 6.0, 2.04, 2.0));
/** Far from every edge: one ring and the middle, with the same second moment. */
const INSIDE_MIDDLE = vec2f(0.28, 0.9);
const INSIDE = vec3f(0.12, 1.08, 0.9);
/** The six places of a ring, and between them those of the next one. */
const TWELVE = array<vec2f, 12>(
  vec2f(1.0, 0.0), vec2f(0.8660254, 0.5), vec2f(0.5, 0.8660254), vec2f(0.0, 1.0), vec2f(-0.5, 0.8660254), vec2f(-0.8660254, 0.5),
  vec2f(-1.0, 0.0), vec2f(-0.8660254, -0.5), vec2f(-0.5, -0.8660254), vec2f(0.0, -1.0), vec2f(0.5, -0.8660254), vec2f(0.8660254, -0.5));
/** So far from the limb, in the same units, an edge is out of reach of all the places. */
const CLEAR: f32 = 3.2;
/** The same of an edge in the rings: what a place gathers of them is wider at its corners. */
const RINGS_CLEAR: f32 = 3.6;

struct MappedOut {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) profile: vec4f,
  @location(1) @interpolate(flat) flux: vec4f,
  @location(2) @interpolate(flat) axes: vec4f,
  @location(3) @interpolate(flat) right: vec4f,   // a pixel to the right and one up, on the map's axes, in radii; the radius
  @location(4) @interpolate(flat) up: vec4f,      // and the share of the mapped disc
  @location(5) @interpolate(flat) ahead: vec3f,   // from the observer to the planet
  @location(6) @interpolate(flat) body: u32,
};

/** The tangent at the body that onScreen() turns into a direction of the screen. */
fn fromScreen(p: vec3f, direction: vec3f) -> vec3f {
  return p - dot(direction, p) / (1.0 + dot(direction, pf.forward)) * (pf.forward + direction);
}

@vertex
fn mappedVertex(@builtin(vertex_index) v: u32, @builtin(instance_index) index: u32) -> MappedOut {
  let inst = drawn[index];
  let r = drawn[pf.discCount + index].reach;
  let direction = bodies[index].direction;
  let extent = r * select(1.0, planet.outer, RINGS);
  let lit = r * min(1.0, bodies[index].versine);
  var out: MappedOut;
  out.position = corner(v, inst.centre, select(0.0, inst.reach + extent + 1.0, inst.reach > 0.0));
  out.profile = vec4f(inst.centre, inst.alpha2, inst.reach);
  out.flux = inst.flux;
  out.axes = vec4f(onScreen(bodies[index].axisU, direction), onScreen(bodies[index].axisV, direction)) * r;
  out.right = vec4f(planet.toMap * fromScreen(pf.right, direction) / r, r);
  out.up = vec4f(planet.toMap * fromScreen(pf.up, direction) / r, smoothstep(SHOWS_FROM, SHOWS_WHOLLY, lit));
  out.ahead = planet.toMap * direction;
  // Seen exactly from the side the rings have no plane to be found on.
  if (abs(out.ahead.z) < 1e-4) { out.ahead.z = 1e-4; }
  out.body = index;
  return out;
}

/** The view of the spheroid as of a unit sphere: what is along the pole is stretched. */
struct Sight {
  right: vec3f, up: vec3f, ahead: vec3f, ahead2: f32,
  limb: vec3f,            // x², xy and y² of the squared distance from the centre, 1 at the limb
  sun: vec3f,
};
fn stretched(p: vec3f) -> vec3f { return vec3f(p.xy, p.z / planet.flat); }
fn sightOf(right: vec3f, up: vec3f, ahead: vec3f) -> Sight {
  let a = stretched(right);
  let b = stretched(up);
  let d = stretched(ahead);
  let d2 = dot(d, d);
  let along = vec2f(dot(a, d), dot(b, d));
  return Sight(a, b, d, d2, vec3f(dot(a, a) - along.x * along.x / d2, dot(a, b) - along.x * along.y / d2, dot(b, b) - along.y * along.y / d2), stretched(planet.sun));
}

/** A sum of the rings from their inner edge out to a distance from the axis. */
fn ringsWithin(row: i32, r: f32) -> vec4f {
  let last = f32(textureDimensions(ringSums).x - 1u);
  let x = clamp((r - planet.inner) / (planet.outer - planet.inner), 0.0, 1.0) * last;
  let i = min(floor(x), last - 1.0);
  return mix(textureLoad(ringSums, vec2i(i32(i), row), 0), textureLoad(ringSums, vec2i(i32(i) + 1, row), 0), x - i);
}
/** The mean of the rings between two distances from the axis, which are at least a texel apart; beyond the rings there is nothing. */
fn ringMean(row: i32, near: f32, far: f32) -> vec4f {
  let texel = (planet.outer - planet.inner) / f32(textureDimensions(ringSums).x - 1u);
  let more = max(0.0, 0.5 * (texel - (far - near)));
  if (far + more <= planet.inner || near - more >= planet.outer) { return vec4f(0.0); }
  return (ringsWithin(row, far + more) - ringsWithin(row, near - more)) / (far - near + 2.0 * more);
}

/** COLOURED_FROM of planetSurface.ts. */
const COLOURED_FROM: f32 = 0.25;
/** A place of the globe under a point of the screen, on the unit sphere: the cosines are those at the spheroid. */
struct Spot { m: vec3f, sunward: f32, mean: f32 };
fn spotAt(s: Sight, at: vec2f) -> Spot {
  let o = at.x * s.right + at.y * s.up;
  let b = dot(o, s.ahead);
  let root = sqrt(max(0.0, b * b - s.ahead2 * (dot(o, o) - 1.0)));
  let m = o - (b + root) / s.ahead2 * s.ahead;
  let normal = inverseSqrt(dot(stretched(m), stretched(m)));
  let sunward = dot(m, s.sun) * normal;
  return Spot(m, sunward, 0.5 * (sunward + root * normal));
}
/** What a pixel to the right and one up are on the sphere at a place of it. */
fn stepAt(s: Sight, m: vec3f, direction: vec3f) -> vec3f {
  return direction - dot(m, direction) / min(-0.12 * sqrt(s.ahead2), dot(m, s.ahead)) * s.ahead;
}
/** The even disc that surface.wgsl draws, which is Lambert's, by the cosine of the Sun. */
fn evenDisc(in: MappedOut) -> f32 { return bodies[in.body].inverseIntegral / abs(in.axes.x * in.axes.w - in.axes.y * in.axes.z); }

/** The law of reflection in each channel, but for the light that falls on a place, by the mean of the two cosines. */
fn tinted(cosine: f32) -> vec4f {
  return exp2(planet.law.x * log2(cosine) + vec4f(planet.law.y, 0.0, planet.law.zw) * log2(max(cosine, COLOURED_FROM)));
}

/** The share of the Sun that the globe leaves to a place of the rings, over so wide a part of it. */
fn sunOnRings(p: vec3f, s: Sight, width: f32) -> f32 {
  let s2 = dot(s.sun, s.sun);
  let along = dot(p, s.sun);
  if (along >= 0.0) { return 1.0; }
  // The nearest that the sunlight comes to the axis of the shadow, in radii of the stretched globe.
  let off = sqrt(max(0.0, dot(p, p) - along * along / s2));
  return smoothstep(-0.5, 0.5, (off - 1.0) / max(width, 0.0015));
}

/** The rings about a place of the view: the light that comes from them, and what is left of a light behind them, before them on
 *  its way from the Sun, and through both at one place. */
struct Ringed { light: vec4f, left: vec3f, far: f32, width: f32 };
/**
 * A spot of the view, `wide` radii across, is a long one on the plane of the rings: it reaches over them along the line of
 * sight, 1 / |ahead.z| as far. That stretch is taken in two, before the middle of the globe, which covers a share of the spot, and
 * behind it. In each the distance from the axis grows all the way.
 */
fn ringsUnder(o: vec3f, ahead: vec3f, s: Sight, wide: f32, covered: f32) -> Ringed {
  var out = Ringed(vec4f(0.0), vec3f(1.0), 0.0, 0.0);
  let p = o.xy - o.z / ahead.z * ahead.xy;
  let e = normalize(ahead.xy);
  let across = vec2f(-e.y, e.x);
  let aside = dot(p, across);
  let middle = dot(p, e);
  let reach = 0.5 * wide / abs(ahead.z);
  out.far = length(p);
  out.width = length(vec2f(2.0 * reach * middle, wide * aside)) / max(out.far, 1e-3);
  for (var way = -1.0; way < 2.0; way += 2.0) {
    let first = max(0.0, way * middle - reach);
    let whole = way * middle + reach - first;
    if (whole <= 0.0) { continue; }
    // A long one is taken in parts, for the distance does not grow evenly.
    let parts = select(1.0, 3.0, whole > 0.1);
    for (var i = 0.0; i < parts; i += 1.0) {
      let near = first + whole * i / parts;
      let far = near + whole / parts;
      let share = (far - near) / (2.0 * reach);
      let a = length(vec2f(aside, near));
      let b = length(vec2f(aside, far));
      let at = 0.5 * (a + b);
      let half = 0.5 * length(vec2f(b - a, wide * aside / max(at, 1e-3)));
      let light = ringMean(0, at - half, at + half);
      if (light.y > 0.0) {
        var open = sunOnRings(vec3f(way * 0.5 * (near + far) * e + aside * across, 0.0), s, wide);
        // The shadow of the globe begins behind the globe: the lesser share holds both.
        if (way > 0.0) { open = min(open, 1.0 - covered); }
        out.light += share * light * open;
      }
      if (covered > 0.0 && way < 0.0) { out.left -= share * ringMean(1, at - half, at + half).xyz; }
    }
  }
  return out;
}

/**
 * What is added to the even disc at a point of the screen `at` (pixels from the centre, y up), averaged over about `width`
 * pixels, for one squared pixel.
 */
fn mappedLight(s: Sight, in: MappedOut, at: vec2f, width: f32) -> vec4f {
  let r = in.right.w;
  var sum = vec4f(0.0);
  let slope = vec2f(s.limb.x * at.x + s.limb.y * at.y, s.limb.y * at.x + s.limb.z * at.y);
  let rho = sqrt(max(dot(slope, at), 1e-12));
  let steep = length(slope) / rho;           // of rho, for a pixel
  let covered = smoothstep(-0.5, 0.5, (1.0 - rho) / (steep * width));
  var ringed: Ringed;
  if (RINGS) { ringed = ringsUnder(at.x * in.right.xyz + at.y * in.up.xyz, in.ahead, s, width / r, covered); }
  if (covered > 0.0) {
    // At the limb the part of the disc under the place.
    let spot = spotAt(s, at * min(1.0, (1.0 - 0.25 * steep * width) / rho));
    let m = spot.m;
    let sunward = spot.sunward;
    let unit = 1.0 / (r * r);
    var light = vec4f(0.0);
    if (sunward > 0.0) {
      let xyz = textureSampleGrad(pattern, patternSampler, m, width * stepAt(s, m, s.right), width * stepAt(s, m, s.up)).xyz;
      light = vec4f(xyz, dot(xyz, planet.scotopic)) * tinted(spot.mean) * sunward * planet.globe;
      if (RINGS) {
        // From the Sun, as to the eye, the light crosses the plane of the rings, if they lie that way.
        let p = vec3f(m.xy, m.z * planet.flat);
        let wide = width / r;
        let up = -p.z / planet.sun.z;
        let far = length(p.xy + up * planet.sun.xy);
        var sunlit = 1.0;
        if (up > 0.0) {
          let half = 0.5 * wide / max(abs(planet.sun.z), 0.02);
          sunlit -= ringMean(1, far - half, far + half).y;
        }
        // Where the Sun is behind the observer the rings hide their own shadow, and one place of them does both.
        let same = max(0.0, 1.0 - abs(far - ringed.far) / max(ringed.width, 1e-5));
        light *= max(0.0, ringed.left.x * sunlit + same * (ringed.left.z - ringed.left.x * ringed.left.y));
      }
    }
    sum = covered * (light * unit - max(0.0, sunward) * evenDisc(in));
  }
  if (RINGS) { sum += ringed.light / (r * r) * planet.rings; }
  return sum;
}

/**
 * The same as all the places give together where the map alone varies: seven of them. The law of reflection changes so little between
 * them that a series from the middle one is enough.
 */
fn insideLight(s: Sight, in: MappedOut, at: vec2f, w: f32) -> vec4f {
  let r = in.right.w;
  let middle = spotAt(s, at);
  let dx = INSIDE.z * w * stepAt(s, middle.m, s.right);
  let dy = INSIDE.z * w * stepAt(s, middle.m, s.up);
  let power = planet.law.x + select(vec4f(0.0), vec4f(planet.law.y, 0.0, planet.law.zw), middle.mean > COLOURED_FROM);
  let bend = 0.5 * (power - 1.0);
  let first = textureSampleGrad(pattern, patternSampler, middle.m, dx, dy).xyz;
  var light = INSIDE_MIDDLE.x * middle.sunward * vec4f(first, dot(first, planet.scotopic));
  var sunward = INSIDE_MIDDLE.x * middle.sunward;
  for (var i = 0u; i < 12u; i += 2u) {
    let spot = spotAt(s, at + INSIDE.y * w * TWELVE[i]);
    let xyz = textureSampleGrad(pattern, patternSampler, spot.m, dx, dy).xyz;
    let more = spot.mean / middle.mean - 1.0;
    light += INSIDE.x * spot.sunward * vec4f(xyz, dot(xyz, planet.scotopic)) * (1.0 + more * power * (1.0 + more * bend));
    sunward += INSIDE.x * spot.sunward;
  }
  return light * tinted(middle.mean) * planet.globe / (r * r) - sunward * evenDisc(in);
}

/** What of the plane of the rings lies under the places about a point of the screen: the place there, its distance from the axis and
 *  how that changes for a pixel, and between which distances all of it is. `across`: the longest that a pixel is on the plane, `spread`:
 *  the sum of the squares of what one to the right and one up are. */
struct Under { p: vec2f, far: f32, slope: f32, least: f32, most: f32, across: f32, spread: f32 };
fn ringsAbout(in: MappedOut, d: vec2f, reach: f32) -> Under {
  let a = in.right.xy - in.right.z / in.ahead.z * in.ahead.xy;
  let b = in.up.xy - in.up.z / in.ahead.z * in.ahead.xy;
  let p = d.x * a + d.y * b;
  let far = max(length(p), 1e-6);
  let slope = length(vec2f(dot(a, p), dot(b, p))) / far;
  let across = 1.0 / (in.right.w * abs(in.ahead.z));
  let way = reach * across;
  let texel = (planet.outer - planet.inner) / f32(textureDimensions(ringSums).x - 1u);
  // A straight line runs off a circle to its outer side.
  return Under(p, far, slope, far - slope * reach - texel, far + min(slope * reach + 0.5 * way * way / far, way) + texel, across,
               dot(a, a) + dot(b, b));
}

// The profile across a straight edge, ¾t − ¼t³ with t = x / √(1 + x²), as steps at these distances: how much of the difference
// between the sums on both sides each of them has. Within 0.01 of the profile.
const EDGES = array<vec2f, 6>(vec2f(0.15, 0.136487), vec2f(0.45, 0.2665), vec2f(0.8, 0.196996), vec2f(1.2, 0.09541),
                              vec2f(1.8, 0.036074), vec2f(3.2, 0.007056));
/** The light of the rings through the whole profile where nothing else is within reach, from the sums over them. */
fn ringsAlone(under: Under, a: f32) -> vec4f {
  let texel = (planet.outer - planet.inner) / f32(textureDimensions(ringSums).x - 1u);
  let span = max(under.slope * a, 0.5 * texel);
  // The distance grows to both sides of the straight line.
  let far = under.far + 0.25 * a * a * max(0.0, under.spread - under.slope * under.slope) / under.far;
  var light = vec4f(0.0);
  for (var i = 0u; i < 6u; i++) {
    let e = EDGES[i];
    light += e.y * (ringsWithin(0, far + e.x * span) - ringsWithin(0, far - e.x * span));
  }
  return light / span;
}

/** Whether the shadow of the rings is out of reach of the places about one of the globe, `reach` pixels from it. */
fn unshadowed(s: Sight, in: MappedOut, m: vec3f, reach: f32, a: f32) -> bool {
  let dx = stepAt(s, m, s.right);
  let dy = stepAt(s, m, s.up);
  // The distance from the axis where the sunlight crosses the plane of the rings, if it does.
  let up = -m.z * planet.flat / planet.sun.z;
  let toUp = planet.flat / planet.sun.z;
  let rise = abs(toUp) * length(vec2f(dx.z, dy.z));
  // The slope changes over the places, but not by twice.
  if (up + 2.0 * reach * rise < 0.0) { return true; }
  let far = length(m.xy + up * planet.sun.xy);
  let steep = length(vec2f(length(dx.xy - toUp * dx.z * planet.sun.xy), length(dy.xy - toUp * dy.z * planet.sun.xy)));
  let more = 2.0 * reach * steep + a / (in.right.w * max(abs(planet.sun.z), 0.02));
  return far + more < planet.inner || far - more > planet.outer;
}

@fragment
fn mappedFragment(in: MappedOut) -> @location(0) vec4f {
  let visibility = textureLoad(skyMask, vec2i(in.position.xy), 0).x;
  if (visibility <= 0.0) { discard; }
  let d = vec2f(in.position.x - in.profile.x, in.profile.y - in.position.y);
  let s = in.profile.z;
  let reach = in.profile.w;
  let edge = moffat(reach * reach, s);
  let even = surfacePixel(d, Seen(in.axes.xy, in.axes.zw, s, reach, edge, in.body)).x;
  var light = vec4f(even);
  if (in.up.w > 0.0) {
    let sight = sightOf(in.right.xyz, in.up.xyz, in.ahead);
    let r = in.right.w;
    let a = sqrt(s + 0.2336);
    if (length(d) < select(1.0, planet.outer, RINGS) * r + 4.0 * a) {
      let slope = vec2f(sight.limb.x * d.x + sight.limb.y * d.y, sight.limb.y * d.x + sight.limb.z * d.y);
      let rho2 = dot(slope, d);
      var sum = vec4f(0.0);
      // Where the limb and the terminator are out of reach the map alone varies under the profile.
      let steep = CLEAR * a / r;
      let rho = sqrt(rho2);
      // A map that is coarser than the pixels is drawn as wide as its texels ask for.
      let w = max(a, 0.45 * planet.texel * r);
      var inside = 1.0 - rho > steep * 1.1 && in.up.w >= 1.0 && litBeyond(sight, d, steep);
      let beside = rho - 1.0 > steep * 1.15;
      var everywhere = !inside && (RINGS || !beside);     // whether it takes all the places
      if (RINGS) {
        let reach = RINGS_CLEAR * a;
        let under = ringsAbout(in, d, reach);
        let away = under.most < planet.inner || under.least > planet.outer;
        let wide = reach * under.across;
        if (inside) {
          // Behind the globe nobody sees them.
          let hidden = dot(under.p, normalize(in.ahead.xy)) > wide;
          inside = (away || hidden) && unshadowed(sight, in, spotAt(sight, d).m, INSIDE.y * w + reach, w);
          everywhere = !inside;
        } else if (beside) {
          if (away) {
            everywhere = false;
          } else {
            // Beside the globe: in the Sun, in its shadow, or at the edge of that.
            let along = dot(under.p, sight.sun.xy);
            let s2 = dot(sight.sun, sight.sun);
            let off = sqrt(max(0.0, dot(under.p, under.p) - along * along / s2));
            let edgeOfShadow = wide + a / r + 0.00075;
            let sunlit = along > wide * sqrt(s2) || off - 1.0 > edgeOfShadow;
            let dark = along < -wide * sqrt(s2) && 1.0 - off > edgeOfShadow;
            let bend = 0.5 * pow(1.5 * a * under.across, 2.0) / under.far;
            if (dark) {
              everywhere = false;
            } else if (sunlit && bend < 0.35 * under.slope * a) {
              everywhere = false;
              sum = ringsAlone(under, a) / (r * r) * planet.rings;
            }
          }
        }
      }
      if (inside) {
        sum = insideLight(sight, in, d, w);
      } else if (everywhere) {
        sum = MIDDLE.x * mappedLight(sight, in, d, MIDDLE.y * a);
        for (var k = 0u; k < 3u; k++) {
          let ring = RINGS_AT[k];
          for (var i = 0u; i < 6u; i++) {
            sum += ring.x * mappedLight(sight, in, d + ring.y * a * TWELVE[(2u * i + k) % 12u], ring.z * a);
          }
        }
      }
      // The flux was divided by the integral of the tapered profile (points.wgsl modulate).
      let q = 1.0 + reach * reach / s;
      light += in.up.w * sum * (1.0 - 1.0 / (q * q) - edge * PI * reach * reach);
    }
  }
  if (all(light <= vec4f(0.0))) { discard; }
  return in.flux * (max(vec4f(0.0), light) * visibility);
}

/** Whether the Sun stands clear of the horizon of the place under the pixel. */
fn litBeyond(s: Sight, d: vec2f, clear: f32) -> bool {
  let o = d.x * s.right + d.y * s.up;
  let b = dot(o, s.ahead);
  let root = sqrt(max(0.0, b * b - s.ahead2 * (dot(o, o) - 1.0)));
  return dot(o - (b + root) / s.ahead2 * s.ahead, s.sun) > clear;
}
