// The disc of a star, from what the survey knows of it: V, colour temperature and parallax.
//
// Its size follows from its light: a photosphere at T shines B(T), so the disc is as large as its irradiance needs. The
// rest is a reconstruction. No such map of these stars exists, and none is claimed: the scales, contrasts and times
// below follow the star's temperature and gravity, and where things lie on the disc follows a seed, the star's own.
// Everything is brightness as a change of temperature, and the integral of surface.ts keeps the catalogue's flux.
import { cross, unit, type Mat3, type Vec3 } from '../astro/vec.ts';
import { CELL_FLOOR, CYCLE_LIVES } from './cells.ts';
import { limbDarkening, normalizeSpectrumToV } from './sources.ts';
import { BAND_CENTRE_NM, BAND_COUNT, CIE_V_SCOTOPIC, CIE_X, CIE_Y, CIE_Z } from './spectralData.ts';
import { darkestSpot, spotDepth, type Spot, type Surface, type Wave } from './surface.ts';

const SUN_K = 5772,
  SUN_GRAVITY = 27400; // cm s⁻²
const SUN_RADIUS_AU = 695700 / 149597870.7;
/** c₂, nm K, as the shaders have it, and 2hc² at 550 nm, W m⁻² sr⁻¹ nm⁻¹. */
const C2 = 14387768.8,
  PLANCK_550 = ((2 * 6.62607015e-34 * 299792458 ** 2) / 550e-9 ** 5) * 1e-9;
/** A star without a usable parallax is taken to be this far at least, radians. */
const LEAST_PARALLAX = 2.5e-9;

export interface Star {
  /** Angular radius, radians. */
  readonly angularRadius: number;
  /** W m⁻² nm⁻¹ above the atmosphere, 16 bands: the spectrum points.wgsl gives the star as a point. */
  readonly irradiance: readonly number[];
  readonly temperature: number;
  /** Solar units, and log g in cm s⁻². The mass behind g is L^¼, good to a factor of about three. */
  readonly radius: number;
  readonly logGravity: number;
}

/** B(λ, T) relative to 2hc² / (550 nm)⁵, as planckRelative in common.wgsl. */
export const planck = (nm: number, t: number) => (nm / 550) ** -5 / Math.expm1(Math.min(C2 / (nm * t), 80));

/** The angular radius alone, without allocation: α² = E / (π B), the same in every band of a Planck spectrum. */
export function angularRadiusOf(v: number, temperature: number) {
  let y = 0,
    sum = 0;
  for (let b = 0; b < BAND_COUNT; b++) {
    y += planck(BAND_CENTRE_NM[b]!, temperature) * CIE_Y[b]!;
    sum += CIE_Y[b]!;
  }
  return Math.sqrt((3.631e-11 * 10 ** (-0.4 * v) * sum) / (y * Math.PI * PLANCK_550));
}

export function starFrom(v: number, temperature: number, parallax: number): Star {
  const irradiance = normalizeSpectrumToV(
    BAND_CENTRE_NM.map((nm) => planck(nm, temperature)),
    v,
  );
  const angularRadius = angularRadiusOf(v, temperature);
  const radius = angularRadius / Math.max(parallax, LEAST_PARALLAX) / SUN_RADIUS_AU;
  const mass = radius < 0.05 ? 0.6 : (radius * radius * (temperature / SUN_K) ** 4) ** 0.25;
  return { angularRadius, irradiance, temperature, radius, logGravity: Math.log10((SUN_GRAVITY * mass) / radius ** 2) };
}

/** Plane waves in the broad unevenness of a star. */
const WAVES = 20;

/** mulberry32. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ramp = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const onSphere = (next: () => number): Vec3 => {
  const z = 2 * next() - 1,
    a = 2 * Math.PI * next(),
    s = Math.sqrt(1 - z * z);
  return [s * Math.cos(a), s * Math.sin(a), z];
};

/** l₀ + l₁ μ + l₂ μ² nearest to the grey atmosphere's law in Y, by least squares over the disc. */
export function limbLaw(temperature: number): Vec3 {
  const m = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  let y = 0;
  const weight = CIE_Y.map((c, b) => {
    const w = c * planck(BAND_CENTRE_NM[b]!, temperature);
    y += w;
    return w;
  });
  for (let i = 0; i < 64; i++) {
    const mu = (i + 0.5) / 64,
      p = [1, mu, mu * mu];
    const value = weight.reduce((s, w, b) => s + w * limbDarkening(BAND_CENTRE_NM[b]!, mu, temperature), 0) / y;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) m[r]![c]! += mu * p[r]! * (c < 3 ? p[c]! : value);
  }
  for (let i = 0; i < 3; i++)
    for (let r = 0; r < 3; r++)
      if (r !== i) {
        const k = m[r]![i]! / m[i]![i]!;
        for (let c = i; c < 4; c++) m[r]![c]! -= k * m[i]![c]!;
      }
  return [m[0]![3]! / m[0]![0]!, m[1]![3]! / m[1]![1]!, m[2]![3]! / m[2]![2]!];
}

/** d ln Y / d ln T, then that of X, Y, Z and V′ in units of it. */
export function colourResponse(temperature: number): { steepness: number; response: [number, number, number, number] } {
  const [x, y, z, v] = [CIE_X, CIE_Y, CIE_Z, CIE_V_SCOTOPIC].map((c) => {
    let sum = 0,
      slope = 0;
    for (let b = 0; b < BAND_COUNT; b++) {
      const h = C2 / (BAND_CENTRE_NM[b]! * temperature),
        light = c[b]! * planck(BAND_CENTRE_NM[b]!, temperature);
      sum += light;
      slope += (light * h) / -Math.expm1(-h);
    }
    return slope / sum;
  }) as [number, number, number, number];
  return { steepness: y, response: [x / y, 1, z / y, v / y] };
}

/** Y of a blackbody at t over Y at t0, less one. */
function dimming(t: number, t0: number) {
  let a = 0,
    b = 0;
  for (let i = 0; i < BAND_COUNT; i++) {
    a += CIE_Y[i]! * planck(BAND_CENTRE_NM[i]!, t);
    b += CIE_Y[i]! * planck(BAND_CENTRE_NM[i]!, t0);
  }
  return a / b - 1;
}

export interface Photosphere {
  readonly surface: Surface;
  /** The pole in ICRS, and the turn about it in radians a day. */
  readonly pole: Vec3;
  readonly spin: number;
  /** Days a convective cell lives, zero without convection. */
  readonly cellLife: number;
}

/**
 * The reconstruction. Convection follows 3D models of stellar surfaces: the size of a granule is the fit of
 * Trampedach et al. (2013), log₁₀ d/Mm = 1.3210 log T − 1.0970 log g + 0.0306; its life is the Sun's 8 minutes scaled
 * by the pressure scale height over the sound speed, √T / g; its bolometric contrast, 15 % for the Sun, grows with T
 * and at low g with a power chosen to pass 3 % for a red dwarf and 20 % for a supergiant. Y follows T more steeply
 * than T⁴, so its contrast is larger. Below log g = 1.2 the cells grow past the fit toward half the radius, the few
 * giant ones that 3D models of red supergiants show (Chiavassa et al. 2009). Convection fades out from 7000 to
 * 8500 K, where the outer layers stop carrying it. Spots belong to cool dwarfs, whose activity is drawn from the seed.
 */
export function photosphere(star: Star, seed: number): Photosphere {
  const { temperature: T, logGravity: logg, radius } = star;
  const next = random(seed),
    hot = ramp(7000, 8500, T),
    dwarf = ramp(3.4, 4, logg),
    compact = logg > 6.5;
  const gravity = 10 ** logg / SUN_GRAVITY;
  const { steepness, response } = colourResponse(T),
    most = Math.max(...response);
  const pole = onSphere(next);

  const convective = compact ? 0 : 1 - hot;
  const contrast =
    convective * Math.min(0.36, (steepness / 4) * Math.min(0.2, 0.15 * (T / SUN_K) ** 2 * gravity ** -0.12));
  const granule =
    ((1 + 3 * (1 - ramp(0, 1.2, logg))) * 10 ** (1.321 * Math.log10(T) - 1.097 * logg + 0.0306)) / (695.7 * radius);
  const cellLife = ((500 / 86400) * Math.sqrt(T / SUN_K)) / gravity;
  // A cut through Voronoi cells shows them about three quarters of a box wide.
  const frequency = 0.75 / Math.min(0.5, granule);

  // Unevenness wider than a cell: some eight cells across under convection, a few broad patches on a hot star.
  const waves: Wave[] = [],
    broad = contrast > 0.005 ? Math.max(3, (2 * Math.PI * frequency) / 8) : 12;
  const uneven = compact ? 0 : convective * 0.15 * contrast + hot * 0.01;
  // Spread over directions and frequencies: fewer waves, or waves at random, show as a weave.
  const count = uneven > 0 ? WAVES : 0,
    from = next();
  for (let i = 0; i < count; i++) {
    const k = 2 * (broad / 2) ** ((((i * 7) % WAVES) + next()) / WAVES);
    const z = (i + 0.2 + 0.6 * next()) / WAVES,
      a = 2 * Math.PI * (from + i * 0.61803398875),
      c = Math.sqrt(1 - z * z);
    const d: Vec3 = [c * Math.cos(a), c * Math.sin(a), z];
    waves.push({
      k: [k * d[0], k * d[1], k * d[2]],
      amplitude: uneven * Math.sqrt(2 / count),
      phase: 2 * Math.PI * next(),
      rate: ((next() - 0.5) * 2 * Math.PI) / (20 * Math.max(cellLife, 0.05)),
    });
  }

  // A turn: a day or so for a hot star, weeks for a cool dwarf, the pace of a few km/s for a giant.
  const around = (2 * Math.PI * radius * 695700) / 86400;
  const speed = hot > 0.5 ? 60 + 180 * next() : 2 + 4 * next();
  const days =
    dwarf > 0.5 && hot < 0.5 && !compact ? 8 + 32 * next() ** 0.7 : compact ? 1 + 3 * next() : around / speed;
  const spin = (2 * Math.PI) / days;

  const spots: Spot[] = [];
  const active = compact ? 0 : dwarf * (1 - ramp(6000, 6900, T)) * (0.15 + 0.85 * next() ** 2);
  const groups = Math.round(7 * active);
  if (groups) {
    // Umbrae some 1700 K cooler than the Sun, 300 K cooler than a red dwarf. Bounded so that no channel goes negative.
    const cold = dimming(T - Math.min(1800, Math.max(250, 0.6 * (T - 3100) + 250)), T);
    const deepest = 1 - (1 - 0.97 / most) / (1 + contrast * CELL_FLOOR);
    const depth = Math.max(cold, -0.8 * Math.max(0, deepest));
    for (let i = 0; i < groups; i++) {
      const latitude = (next() < 0.5 ? -1 : 1) * (0.12 + 0.5 * next()),
        longitude = 2 * Math.PI * next();
      const size = (0.022 + 0.05 * next() * Math.sqrt(active)) * (1 + 0.8 * (1 - ramp(3300, 5200, T)));
      // The equator turns a fifth faster than the pole.
      const drift = -0.2 * spin * Math.sin(latitude) ** 2;
      const at = (dl: number, db: number): Vec3 => {
        const b = latitude + db,
          l = longitude + dl / Math.cos(latitude);
        return [Math.cos(b) * Math.cos(l), Math.cos(b) * Math.sin(l), Math.sin(b)];
      };
      // A leading spot and a smaller follower, in a brighter patch of faculae.
      spots.push({ centre: at(0, 0), east: size * 1.15, north: size, amplitude: 0.75 * depth, drift });
      spots.push({
        centre: at(-3.6 * size, size * Math.sign(latitude) * 0.8),
        east: size * 0.8,
        north: size * 0.6,
        amplitude: 0.55 * depth,
        drift,
      });
      spots.push({ centre: at(-1.8 * size, 0), east: size * 4.5, north: size * 3, amplitude: 0.05, drift });
    }
  }
  return {
    surface: {
      id: 'procedural photosphere',
      limb: limbLaw(T),
      waves,
      spots,
      response,
      ...(contrast > 0.005 ? { cells: { frequency, contrast, seed: seed >>> 0, cycle: CYCLE_LIVES * cellLife } } : {}),
    },
    pole,
    spin,
    cellLife: contrast > 0.005 ? cellLife : 0,
  };
}

/** The surface at an instant. Groups drift over each other: where they meet, the shadow is no deeper than one can be. */
export function surfaceAt({ surface }: Photosphere, days: number): Surface {
  if (!surface.spots.length) return surface;
  const share = (0.97 * darkestSpot(surface)) / spotDepth(surface.spots, days);
  return share >= 1
    ? surface
    : { ...surface, spots: surface.spots.map((t) => (t.amplitude < 0 ? { ...t, amplitude: share * t.amplitude } : t)) };
}

/** GCRS → body axes at an instant: the third is the pole. */
export function starFrame(p: Photosphere, days: number): Mat3 {
  const z = p.pole,
    a = unit(cross(Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], z)),
    b = cross(z, a);
  const w = (p.spin * days) % (2 * Math.PI),
    c = Math.cos(w),
    s = Math.sin(w);
  return [
    [c * a[0] + s * b[0], c * a[1] + s * b[1], c * a[2] + s * b[2]],
    [c * b[0] - s * a[0], c * b[1] - s * a[1], c * b[2] - s * a[2]],
    [z[0], z[1], z[2]],
  ];
}
