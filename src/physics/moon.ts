// Lunar photometry. The level comes from the ROLO model of Kieffer & Stone (2005, AJ 129, 2887), model 311g, on the
// SI scale of air-LUSI (SI_SCALE below),
// table 4, with the printed (negative) sign of d2 (as corrected in ReflexWorld N3-R); the spatial pattern comes
// from the map of the surface and its law of reflection. The disc shader uses L = E · k · a · F · μ₀/(μ₀ + μ), F being the law
// over Lommel–Seeliger (lunarSurface.ts); here k is chosen so that the disc integral equals the ROLO disk-equivalent reflectance: E_moon = A · sin²(α) · E_sun at the Moon.
import { MOON_RADIUS_KM } from '../astro/bodies.ts';
import { cross, DEG, dot, mul, norm, scale, unit, type Mat3, type Vec3 } from '../astro/vec.ts';
import { between, lunarFacingTable, lunarSurfaceTable, SURFACE_LONGITUDES, surfaceRowInto } from './lunarSurface.ts';
import { shadowAngles, shadowInto, shadowReaches, type ShadowAngles, type ShadowState } from './eclipse.ts';
import { BAND_CENTRE_NM, BAND_COUNT, BAND_WIDTH_NM } from './spectralData.ts';

const ROLO_MIN = 1.55 * DEG,
  ROLO_MAX = 97 * DEG;
// ROLO's absolute scale is not SI-traceable (USGS: 5–10%). air-LUSI measured the disk reflectance SI-traceably
// above 20 km (Woodward et al. 2022, https://doi.org/10.1088/1681-7575/ac64dc; data https://doi.org/10.18434/mds2-3397,
// k=1 ≲ 0.7%). Over its four 2022 nights (waxing, 13°–60°) air-LUSI / ROLO weighted by ȳ × the solar spectrum is
// 1.086, 1.074, 1.064, 1.070: mean 1.073, sd 0.95%. NIST Whipple (2012, waning ~25°) is the independent check
// (tests/transfer.test.ts); LIME's comparisons put ROLO 5–8% below air-LUSI as well. Only the scale is taken:
// ROLO's spectral shape and phase law stay as published.
const SI_SCALE = 1.073;
// ROLO filters bracketing 380–780 nm, https://doi.org/10.1086/430185, Table 4.
// λ (nm), a0 a1 a2 a3, b1 b2 b3, d1 d2 d3
const BANDS = [
  [355.1, -2.71924, -1.74298, 0.44523, -0.23315, 0.03492, 0.01142, -0.00383, 0.33875, 0.01612, -0.00996],
  [405.0, -2.35754, -1.72134, 0.40337, -0.21105, 0.03505, 0.01043, -0.00341, 0.35235, -0.03818, -0.00006],
  [412.3, -2.34185, -1.74337, 0.42156, -0.21512, 0.03141, 0.01364, -0.00472, 0.36591, -0.05902, 0.0008],
  [414.4, -2.43367, -1.72184, 0.436, -0.22675, 0.03474, 0.01188, -0.00422, 0.35558, -0.03247, -0.00503],
  [441.6, -2.31964, -1.72114, 0.37286, -0.19304, 0.03736, 0.01545, -0.00559, 0.37935, -0.09562, 0.0097],
  [465.8, -2.35085, -1.66538, 0.41802, -0.22541, 0.04274, 0.01127, -0.00439, 0.3345, -0.02546, -0.00484],
  [475.0, -2.28999, -1.6318, 0.36193, -0.20381, 0.04007, 0.01216, -0.00437, 0.33024, -0.03131, 0.00222],
  [486.9, -2.23351, -1.68573, 0.37632, -0.19877, 0.03881, 0.01566, -0.00555, 0.3659, -0.08945, 0.00678],
  [544.0, -2.13864, -1.60613, 0.27886, -0.16426, 0.03833, 0.01189, -0.0039, 0.3719, -0.10629, 0.01428],
  [549.1, -2.10782, -1.66736, 0.41697, -0.22026, 0.03451, 0.01452, -0.00517, 0.36814, -0.09815, 0.0],
  [553.8, -2.12504, -1.6597, 0.38409, -0.20655, 0.04052, 0.01009, -0.00388, 0.37206, -0.10745, 0.00347],
  [665.1, -1.88914, -1.58096, 0.30477, -0.17908, 0.04415, 0.00983, -0.00389, 0.37141, -0.13514, 0.01248],
  [693.1, -1.8941, -1.58509, 0.2808, -0.16427, 0.04429, 0.00914, -0.00351, 0.39109, -0.17048, 0.01754],
  [703.6, -1.92103, -1.60151, 0.36924, -0.20567, 0.04494, 0.00987, -0.00386, 0.37155, -0.13989, 0.00412],
  [745.3, -1.86896, -1.57522, 0.33712, -0.19415, 0.03967, 0.01318, -0.00464, 0.36888, -0.14828, 0.00958],
  [763.7, -1.85258, -1.47181, 0.14377, -0.11589, 0.04435, 0.02, -0.00738, 0.39126, -0.16957, 0.03053],
  [774.8, -1.80271, -1.59357, 0.36351, -0.20326, 0.0471, 0.01196, -0.00476, 0.36908, -0.16182, 0.0083],
  [865.3, -1.74561, -1.58482, 0.35009, -0.19569, 0.04142, 0.01612, -0.0055, 0.392, -0.18837, 0.00978],
] as const;

// Integrate the piecewise-linear spectrum over each renderer band. Only the
// overlap weights depend on wavelength, so compute them once.
const weights = BAND_CENTRE_NM.map((nm) => {
  const w = Array<number>(BANDS.length).fill(0);
  for (let i = 1; i < BANDS.length; i++) {
    const a = BANDS[i - 1]![0],
      b = BANDS[i]![0];
    const lo = Math.max(a, nm - BAND_WIDTH_NM / 2),
      hi = Math.min(b, nm + BAND_WIDTH_NM / 2);
    if (hi <= lo) continue;
    const t = ((hi + lo) / 2 - a) / (b - a),
      share = (hi - lo) / BAND_WIDTH_NM;
    w[i - 1]! += share * (1 - t);
    w[i]! += share * t;
  }
  return w.flatMap((weight, i) => (weight ? [{ weight, i }] : []));
});

/** Disc-integrated Lommel–Seeliger phase curve of a uniform sphere (normalized to 1 at opposition). */
export function lommelSeeligerPhase(g: number) {
  if (g <= 0) return 1;
  if (g >= Math.PI) return 0;
  const c = Math.cos(g / 2),
    c2 = c * c,
    s2 = Math.sin(g / 2) ** 2;
  if (c < 0.03) return 2 * c2 * (1 / 3 + c2 * (1 / 15 + c2 / 35));
  return 1 - (s2 / c) * Math.log(1 / Math.tan(g / 4));
}

/** ROLO ln A per filter. g and Φ (selenographic solar longitude) in radians, θ, φ in degrees. */
function roloLn(g: number, phi: number, thetaDeg: number, phiDeg: number): number[] {
  const gd = g / DEG;
  const p1 = Math.exp(-gd / 4.06054),
    p2 = Math.exp(-gd / 12.8802),
    p3 = Math.cos((gd + 30.5858) / 16.7498);
  const libration = (0.00034115 + 0.00095906 * phi) * thetaDeg + (-0.0013425 + 0.00066229 * phi) * phiDeg;
  return BANDS.map(
    ([, a0, a1, a2, a3, b1, b2, b3, d1, d2, d3]) =>
      a0 +
      g * (a1 + g * (a2 + g * a3)) +
      phi * (b1 + phi * phi * (b2 + phi * phi * b3)) +
      libration +
      d1 * p1 +
      d2 * p2 +
      d3 * p3,
  );
}

/** The observed lunar phase curve in V magnitudes (Allen, after Lane & Irvine 1973), phase in degrees. */
const allenPhase = (deg: number) => 0.026 * deg + 4e-9 * deg ** 4;

// The opposition surge below ROLO's range, which Earth sees only near eclipses. Clementine UVVIS (1994, 415 and
// 750 nm, 1406 frames at α < 6°) measured it in a pre-registered test: ln[I/F(0.25–0.75°)/I/F(1.5–2°)] is
// 0.108 and 0.122, against 0.018 for ROLO held below 1.55°. The surge is grey (paired 750 − 415 difference
// −0.0015, 95% interval [−0.008, 0.003]). Its form is shadow hiding, b(α) = 1/(1 + tan(α/2)/h): h is fixed at the
// LROC WAC Hapke maps' disc mean, 0.0598 (Sato et al. 2014), and only the amplitude B was fitted, on half the
// cells, then validated on the other half. The rule and the numbers: lab/moon-opposition/KMOON.md on the branch
// lab/eclipse-limb (9417113).
const SURGE_AMPLITUDE = 4.118,
  SURGE_WIDTH = 0.0598;
const shadowHiding = (g: number) => 1 / (1 + Math.tan(g / 2) / SURGE_WIDTH);
const SURGE_AT_ROLO_MIN = 1 + SURGE_AMPLITUDE * shadowHiding(ROLO_MIN);

/** Grey opposition-surge factor on the hold below 1.55°: exactly 1 from 1.55° up, 1.110 at 0.5°, 1.174 at 0. */
export function oppositionSurge(g: number) {
  return g >= ROLO_MIN ? 1 : (1 + SURGE_AMPLITUDE * shadowHiding(Math.max(0, g))) / SURGE_AT_ROLO_MIN;
}

/**
 * Disk-equivalent reflectance per band: ROLO inside its fitted range 1.55–97°. Toward opposition it is held with the
 * Lommel–Seeliger curve times the measured opposition surge; past 97° (crescents) it follows the observed phase
 * curve, which falls much faster than a smooth Lommel–Seeliger sphere because of the shadows of a rough surface.
 */
export function lunarReflectance(g: number, phi: number, thetaDeg: number, phiDeg: number): number[] {
  const gc = Math.min(ROLO_MAX, Math.max(ROLO_MIN, g));
  // The ROLO longitude polynomial is fitted near full to quarter Moon. Extrapolating it
  // to ±π would create a jump when the subsolar longitude wraps at new Moon.
  const ln = roloLn(gc, Math.min(ROLO_MAX, Math.max(-ROLO_MAX, phi)), thetaDeg, phiDeg);
  let hold =
    g > ROLO_MAX
      ? 10 ** (-0.4 * (allenPhase(g / DEG) - allenPhase(ROLO_MAX / DEG)))
      : (lommelSeeligerPhase(g) / lommelSeeligerPhase(gc)) * oppositionSurge(g);
  // Allen's empirical curve alone leaves a finite flux at conjunction.
  if (g > 150 * DEG) hold *= lommelSeeligerPhase(g) / lommelSeeligerPhase(150 * DEG);
  const filters = ln.map((v) => SI_SCALE * Math.exp(v));
  return weights.map((row) => hold * row.reduce((sum, { i, weight }) => sum + filters[i]! * weight, 0));
}

export interface AlbedoMap {
  readonly width: number;
  readonly height: number;
  readonly luminance: Float32Array;
}

export interface LunarGeometry {
  /** Unit vector observer → Moon, ENU. */
  readonly direction: Vec3;
  /** Unit vector Moon → Sun, ENU. */
  readonly toSun: Vec3;
  readonly enuToMoon: Mat3;
  readonly phaseAngle: number;
  readonly sunMoonDistanceAu: number;
  readonly earthSunDistanceAu: number;
  /** Effective earthshine per band for the reflectance at 1.55°, relative to the solar irradiance at the observer. */
  readonly earthshine: readonly number[];
}

/** The disc's integral: this many chords toward the Sun, with as many samples on each. */
const SAMPLES = 96;
/**
 * The samples of a chord in units of its half-length, sunlit ones first. Both parts of every chord are divided alike, so
 * these are the same on each: the place toward the Sun, the height over the disc's plane, the width, Lommel–Seeliger's
 * factor, the node of the law before it and the part of the way to the next. An integration computes them once, and a
 * chord only scales them.
 */
const chord = {
  place: new Float64Array(SAMPLES),
  height: new Float64Array(SAMPLES),
  width: new Float64Array(SAMPLES),
  seeliger: new Float64Array(SAMPLES),
  node: new Int32Array(SAMPLES),
  part: new Float64Array(SAMPLES),
};

/** Divides the chords for the phase angle g, with its cosine: exactly at the terminator, −cos g from the middle. */
function divideChord(g: number, cosine: number) {
  const lit = Math.min(SAMPLES - 8, Math.max(8, Math.round((SAMPLES * (1 + cosine)) / 2)));
  const sine = Math.sqrt(1 - cosine * cosine);
  for (let i = 0; i < SAMPLES; i++) {
    const width = i < lit ? (1 + cosine) / lit : (1 - cosine) / (SAMPLES - lit),
      place = i < lit ? (i + 0.5) * width - cosine : (i - lit + 0.5) * width - 1,
      height = Math.sqrt(Math.max(0, 1 - place * place)),
      incidence = place * sine + height * cosine;
    chord.width[i] = width;
    chord.place[i] = place;
    chord.height[i] = height;
    const shines = i < lit && incidence > 0,
      longitude = shines ? (Math.asin(place) + Math.PI / 2 - g) / (Math.PI - g) : 0,
      along = Math.min(1, Math.max(0, longitude)) * (SURFACE_LONGITUDES - 1),
      node = Math.min(SURFACE_LONGITUDES - 2, Math.floor(along));
    chord.seeliger[i] = shines ? incidence / (incidence + height) : 0;
    chord.node[i] = node;
    chord.part[i] = along - node;
  }
}

/**
 * One chord of the disc: adds its samples to the cells, the patches and the two integrals. Its state stays in typed
 * arrays and locals, since a minute's integration is too short for its caller to be optimized.
 */
function addRow(
  cells: Float64Array,
  patches: Float64Array,
  integrals: Float64Array,
  map: AlbedoMap,
  uniform: number,
  table: Float32Array,
  e1: Vec3,
  e2: Vec3,
  toObserver: Vec3,
  j: number,
) {
  const y = (j + 0.5) * (2 / SAMPLES) - 1,
    radius = Math.sqrt(1 - y * y);
  surfaceRowInto(law, table, Math.asin(y));
  const row = Math.floor((j * ROWS) / SAMPLES) * COLS,
    patchRow = Math.floor((j * PATCH_ROWS) / SAMPLES) * PATCH_COLS;
  const { place, height, width, seeliger, node, part } = chord;
  const ax = radius * e1[0],
    ay = radius * e1[1],
    az = radius * e1[2],
    bx = y * e2[0],
    by = y * e2[1],
    bz = y * e2[2],
    cx = radius * toObserver[0],
    cy = radius * toObserver[1],
    cz = radius * toObserver[2];
  sums.fill(0);
  for (let i = 0; i < SAMPLES; i++) {
    const area = radius * width[i]! * (2 / SAMPLES);
    if (area === 0) continue;
    const p = place[i]!,
      h = height[i]!,
      x = radius * p;
    const nx = p * ax + bx + h * cx,
      ny = p * ay + by + h * cy,
      nz = p * az + bz + h * cz;
    const a = area * (uniform >= 0 ? uniform : sampleAlbedo(map, nx, ny, nz)),
      n = node[i]!;
    const sun = a * seeliger[i]! * (law[n]! + part[i]! * (law[n + 1]! - law[n]!)),
      earth = 0.5 * a * between(lunarFacingTable, Math.acos(radius * h) / (Math.PI / 2));
    const k = 4 * Math.floor(((x + 1) * COLS) / 2);
    sums[k]! += sun;
    sums[k + 1]! += sun * x;
    sums[k + 2]! += earth;
    sums[k + 3]! += earth * x;
    if (patches.length === 0) continue;
    const q = 6 * (patchRow + Math.floor(((x + 1) * PATCH_COLS) / 2));
    patches[q]! += sun * x;
    patches[q + 1]! += sun * y;
    patches[q + 2]! += sun;
    patches[q + 3]! += sun * nx;
    patches[q + 4]! += sun * ny;
    patches[q + 5]! += sun * nz;
  }
  for (let c = 0; c < COLS; c++) {
    const k = 6 * (row + c),
      sun = sums[4 * c]!,
      earth = sums[4 * c + 2]!;
    integrals[0]! += sun;
    integrals[1]! += earth;
    cells[k]! += sums[4 * c + 1]!;
    cells[k + 1]! += sun * y;
    cells[k + 2]! += sun;
    cells[k + 3]! += sums[4 * c + 3]!;
    cells[k + 4]! += earth * y;
    cells[k + 5]! += earth;
  }
}

function sampleAlbedo(map: AlbedoMap, nx: number, ny: number, nz: number) {
  const u = 0.5 + Math.atan2(ny, nx) / (2 * Math.PI);
  const v = 0.5 - Math.asin(Math.max(-1, Math.min(1, nz))) / Math.PI;
  const x = Math.min(map.width - 1, Math.max(0, Math.floor(u * map.width)));
  const y = Math.min(map.height - 1, Math.max(0, Math.floor(v * map.height)));
  return map.luminance[y * map.width + x]!;
}

export interface LunarPhotometry {
  readonly kSun: number[];
  readonly kEarth: number[];
  /** The effective earthshine of the geometry, relative to the solar irradiance at the observer. */
  readonly earthshineRelative: readonly number[];
  readonly opposition: number[];
  readonly reflectance: number[];
  /** Projected direction of the bright limb in lunar coordinates. */
  readonly brightAxis: Vec3;
  /** Flux centroids in disc radii (x toward the Sun, y perpendicular) and normalized weights. */
  readonly glare: Vec3[];
  /** Per glare cell: the sunlit moments Σ w x, Σ w y, Σ w and the earthshine's, as the integral weighs them. */
  readonly cells: Float64Array;
  /** Per patch of the disc: the sunlit moments Σ w x, Σ w y, Σ w and Σ w n (lunar body axes); empty if not asked. */
  readonly patches: Float64Array;
  /** The law of the surface at the phase of the integrated disc (lunarSurfaceTable): the disc shader reads it too. */
  readonly surface: Float32Array<ArrayBuffer>;
}

const COLS = 4,
  ROWS = 6;
export const MOON_GLARE_SAMPLES = COLS * ROWS;
/**
 * The Earth's shadow is evaluated once per patch, at its sunlit centroid, not per sample: the penumbra is as wide
 * as the Moon, and S is smooth across a patch. Patches nest in the glare cells, PATCH_SPLIT² to a cell.
 */
const PATCH_SPLIT = 4,
  PATCH_COLS = COLS * PATCH_SPLIT,
  PATCH_ROWS = ROWS * PATCH_SPLIT;
export const MOON_SHADOW_PATCHES = PATCH_COLS * PATCH_ROWS;

const NO_PATCHES = new Float64Array(0);
/** Of the chord at hand: the row of the law, and what it adds to each cell, Σ w and Σ w x of the Sun and of earthshine. */
const law = new Float64Array(SURFACE_LONGITUDES),
  sums = new Float64Array(4 * COLS);

/** `patches`: keep the patches of the disc for the Earth's shadow (lunarEclipseInto). */
export function lunarPhotometry(geometry: LunarGeometry, map: AlbedoMap, patches = false): LunarPhotometry {
  // Integrate in lunar coordinates. The grid follows the Moon, independent of its orientation
  // in the local sky, and no per-sample matrix transform is required.
  const toObserver = unit(mul(geometry.enuToMoon, scale(geometry.direction, -1)));
  const sunBody = mul(geometry.enuToMoon, geometry.toSun);
  const projected = cross(toObserver, cross(sunBody, toObserver));
  const e1 = unit(
    norm(projected) > 1e-9 ? projected : cross(Math.abs(toObserver[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], toObserver),
  );
  const e2 = cross(toObserver, e1);
  // Split each chord exactly at the terminator x = −cos(g) √(1−y²). Even a hairline
  // crescent then has samples, without increasing the integration cost at large phase angles.
  const cosine = Math.min(1, Math.max(-1, dot(sunBody, toObserver)));
  const cells = new Float64Array(MOON_GLARE_SAMPLES * 6),
    patchSums = patches ? new Float64Array(MOON_SHADOW_PATCHES * 6) : NO_PATCHES;
  const uniform = map.width === 1 && map.height === 1 ? map.luminance[0]! : -1;
  const integrals = new Float64Array(2);
  const phase = Math.acos(cosine);
  const surface = lunarSurfaceTable(phase);
  divideChord(phase, cosine);
  for (let j = 0; j < SAMPLES; j++) addRow(cells, patchSums, integrals, map, uniform, surface, e1, e2, toObserver, j);
  const integralSun = integrals[0]!,
    integralEarth = integrals[1]!;
  // Selenographic coordinates of the observer (libration) and of the sub-solar point.
  const thetaDeg = Math.asin(toObserver[2]) / DEG;
  const phiDeg = Math.atan2(toObserver[1], toObserver[0]) / DEG;
  const solarLongitude = Math.atan2(sunBody[1], sunBody[0]);
  const reflectance = lunarReflectance(geometry.phaseAngle, solarLongitude, thetaDeg, phiDeg);
  const sunScale = (geometry.earthSunDistanceAu / geometry.sunMoonDistanceAu) ** 2;
  const kSun = reflectance.map((A) => (integralSun > 0 ? (A * sunScale) / integralSun : 0));
  // Earthshine is seen from almost the direction of its source. The opposition reflectance is held at 1.55°; the
  // surge below it is averaged over the Earth in the irradiance (earthshine.ts).
  const opposition = lunarReflectance(ROLO_MIN, phiDeg * DEG, thetaDeg, phiDeg);
  const kEarth = opposition.map((A) => (integralEarth > 0 ? A / integralEarth : 0));
  const earthshineRelative = geometry.earthshine;
  // Use the band nearest the photopic peak only for the spatial weights. The total
  // illuminance and chromaticity still come from the 16-band spectrum at the eye.
  const ks = kSun[6]!,
    ke = kEarth[6]! * earthshineRelative[6]!;
  const total = ks * integralSun + ke * integralEarth;
  const glare = Array.from({ length: MOON_GLARE_SAMPLES }, (_, i): Vec3 => {
    const moment = (k: number) => cells[i * 6 + k]! * ks + cells[i * 6 + k + 3]! * ke;
    const flux = moment(2);
    return flux > 0 ? [moment(0) / flux, moment(1) / flux, flux / total] : [0, 0, 0];
  });
  return {
    kSun,
    kEarth,
    earthshineRelative,
    reflectance,
    opposition,
    brightAxis: e1,
    glare,
    cells,
    patches: patchSums,
    surface,
  };
}

const angles: ShadowAngles = { sun: 0, earth: 0, separation: 0 };
const point: Vec3 = [0, 0, 0];
const shade = new Float64Array(BAND_COUNT);
const cellSun = new Float64Array(MOON_GLARE_SAMPLES * 3);

/**
 * The Earth's shadow on the disc integrated by lunarPhotometry (moon.eclipseShadow at each patch). Writes into
 * `share` the part of the Sun's term of the disc's flux that reaches it per band, and into `glare` the cells as
 * lunarPhotometry makes them, under the shadow. `shadow` is on the Moon's body axes. Returns false, and writes
 * nothing, when no point of the Moon can be in the penumbra.
 */
export function lunarEclipseInto(
  photometry: LunarPhotometry,
  shadow: ShadowState,
  share: { [band: number]: number },
  glare: Vec3[],
): boolean {
  if (!shadowReaches(shadow, MOON_RADIUS_KM)) return false;
  const { patches, cells } = photometry;
  if (patches.length === 0) throw new Error('lunar photometry made without the patches the shadow needs');
  let whole = 0;
  for (let b = 0; b < BAND_COUNT; b++) share[b] = 0;
  cellSun.fill(0);
  for (let p = 0; p < MOON_SHADOW_PATCHES; p++) {
    const w = patches[p * 6 + 2]!;
    if (!(w > 0)) continue;
    const nx = patches[p * 6 + 3]!,
      ny = patches[p * 6 + 4]!,
      nz = patches[p * 6 + 5]!;
    const r = MOON_RADIUS_KM / Math.hypot(nx, ny, nz);
    point[0] = nx * r;
    point[1] = ny * r;
    point[2] = nz * r;
    shadowInto(shadowAngles(shadow, point, angles), shade);
    whole += w;
    for (let b = 0; b < BAND_COUNT; b++) share[b]! += w * shade[b]!;
    const c = 3 * (Math.floor(p / PATCH_COLS / PATCH_SPLIT) * COLS + Math.floor((p % PATCH_COLS) / PATCH_SPLIT));
    const v = shade[6]!;
    cellSun[c]! += v * patches[p * 6]!;
    cellSun[c + 1]! += v * patches[p * 6 + 1]!;
    cellSun[c + 2]! += v * w;
  }
  for (let b = 0; b < BAND_COUNT; b++) share[b] = whole > 0 ? share[b]! / whole : 1;
  // The glare cells of lunarPhotometry, with the Sun's moments of each cell under the shadow.
  const ks = photometry.kSun[6]!,
    ke = photometry.kEarth[6]! * photometry.earthshineRelative[6]!;
  let total = 0;
  for (let i = 0; i < MOON_GLARE_SAMPLES; i++) total += ks * cellSun[i * 3 + 2]! + ke * cells[i * 6 + 5]!;
  for (let i = 0; i < MOON_GLARE_SAMPLES; i++) {
    const g = glare[i]!;
    const flux = ks * cellSun[i * 3 + 2]! + ke * cells[i * 6 + 5]!;
    if (flux > 0 && total > 0) {
      g[0] = (ks * cellSun[i * 3]! + ke * cells[i * 6 + 3]!) / flux;
      g[1] = (ks * cellSun[i * 3 + 1]! + ke * cells[i * 6 + 4]!) / flux;
      g[2] = flux / total;
    } else g[0] = g[1] = g[2] = 0;
  }
  return true;
}

export { MOON_RADIUS_KM };
