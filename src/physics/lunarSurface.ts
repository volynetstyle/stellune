// How the lunar surface reflects: one law for the whole Moon, over its map of reflectance (public/textures/moon.webp).
// It knows the directions of the light and of the eye, not where the light comes from: sunlight, earthshine and an
// eclipse meet the same surface. The disc shader (scene.wgsl moonDisc) and the disc's integral (moon.ts) read the same table.
//
// The law is Hapke's (2012) bidirectional reflectance with his 1984 roughness, with one set of parameters: the medians
// of the near side in the LROC WAC parameter maps (Sato et al. 2014, doi:10.1002/2013JE004580), weighted over the
// bands by ȳ × the solar spectrum. DSCOVR EPIC, another spacecraft and camera, judged it with the map in a
// pre-registered test on ten dates at 4°–14° of phase: 0.038 mag RMS per 1′ patch, against 0.112 for the former
// texture with Lommel–Seeliger. Beyond 14° it only agrees with WAC's own model; nothing independent has tested it there.
// The rules and the numbers: lab/moon-surface on the branch of that name (22fffa0).
const W = 0.32420278,
  B = 0.23587914,
  C = 0.34214676,
  B_S0 = 1.7713476,
  H_S = 0.05181499;
const TAN_ROUGHNESS = Math.tan((23.657 * Math.PI) / 180);
const CHI = 1 / Math.sqrt(1 + Math.PI * TAN_ROUGHNESS ** 2);
const GAMMA = Math.sqrt(1 - W),
  R0 = (1 - GAMMA) / (1 + GAMMA);

/** Chandrasekhar's H for isotropic scatterers (Hapke 2002, eq. 13). */
const scattered = (x: number) =>
  1 / (1 - W * (x * R0 + (x > 0 ? ((1 - 2 * R0 * x) / 2) * x * Math.log((1 + x) / x) : 0)));

// Tilted facets of the rough surface at the angle x from the vertical.
const e1 = (x: number) => (x > 0 ? Math.exp(-2 / (Math.PI * TAN_ROUGHNESS * Math.tan(x))) : 0);
const e2 = (x: number) => (x > 0 ? Math.exp(-1 / (Math.PI * TAN_ROUGHNESS * TAN_ROUGHNESS * Math.tan(x) ** 2)) : 0);
/** One Henyey–Greenstein lobe: forward for sign 1, backward for −1, over the phase angle. */
const lobe = (cosG: number, sign: number) => (1 - B * B) / (1 - sign * 2 * B * cosG + B * B) ** 1.5;

/** What one grain scatters, with the surge toward opposition: the phase angle alone decides it. */
const grain = (g: number) =>
  (((1 + C) / 2) * lobe(Math.cos(g), 1) + ((1 - C) / 2) * lobe(Math.cos(g), -1)) *
  (1 + B_S0 / (1 + Math.tan(g / 2) / H_S));

/** Bidirectional reflectance (sr⁻¹) at the cosines of incidence and emergence, g apart (radians). */
export function lunarReflection(mu0: number, mu: number, g: number, single = grain(g)): number {
  const cosG = Math.cos(g),
    i = Math.acos(Math.min(1, mu0)),
    e = Math.acos(Math.min(1, mu)),
    si = Math.sin(i),
    se = Math.sin(e);
  const cosPsi = si * se > 1e-12 ? Math.min(1, Math.max(-1, (cosG - mu0 * mu) / (si * se))) : 1;
  const psi = Math.acos(cosPsi),
    s2 = (1 - cosPsi) / 2;
  // The facets' effective cosines and the shadows they cast on each other. No array or closure here: the table takes
  // hundreds of these values at a time, and the frame must not leave garbage (checks/alloc.mts).
  const t = TAN_ROUGHNESS,
    e1i = e1(i),
    e1e = e1(e),
    e2i = e2(i),
    e2e = e2(e);
  const level0 = CHI * (mu0 + (si * t * e2i) / (2 - e1i)),
    level = CHI * (mu + (se * t * e2e) / (2 - e1e));
  let mu0e: number, mue: number, tail: number;
  if (i <= e) {
    const d = 2 - e1e - (psi / Math.PI) * e1i;
    mu0e = CHI * (mu0 + (si * t * (cosPsi * e2e + s2 * e2i)) / d);
    mue = CHI * (mu + (se * t * (e2e - s2 * e2i)) / d);
    tail = (CHI * mu0) / level0;
  } else {
    const d = 2 - e1i - (psi / Math.PI) * e1e;
    mu0e = CHI * (mu0 + (si * t * (e2i - s2 * e2e)) / d);
    mue = CHI * (mu + (se * t * (cosPsi * e2i + s2 * e2e)) / d);
    tail = (CHI * mu) / level;
  }
  const f = Math.exp(-2 * Math.tan(Math.min(psi, Math.PI - 1e-9) / 2));
  const shadows = ((mue / level) * (mu0 / level0) * CHI) / (1 - f + f * tail);
  return ((W / (4 * Math.PI)) * mu0e * (single + scattered(mu0e) * scattered(mue) - 1) * shadows) / (mu0e + mue);
}

/** Nodes of the law's table: photometric longitude from the terminator to the bright limb, latitude from equator to cusp. */
export const SURFACE_LONGITUDES = 32,
  SURFACE_LATITUDES = 17,
  SURFACE_FACING = 17;

/** The law over Lommel–Seeliger's μ₀/(μ₀ + μ): smooth over the lit disc, with a finite limit at every edge. */
const overLommelSeeliger = (mu0: number, mu: number, g: number, single = grain(g)) =>
  (lunarReflection(mu0, mu, g, single) * (mu0 + mu)) / mu0;
/** The edges are limits: taken this far inside, as a share of the table. */
const INSIDE = 1e-3;

/**
 * The law at the phase g, over Lommel–Seeliger, at SURFACE_LONGITUDES × SURFACE_LATITUDES equally spaced nodes that the lit part of
 * the disc fills exactly. Linear interpolation is within 0.1 % RMS and 0.7 % at worst of the law over 1′ of the disc.
 * Half of it is computed: by reciprocity the law is the same where the light and the eye have changed places, and that
 * is the place as far from the bright limb as this one from the terminator.
 */
export function lunarSurfaceTable(g: number): Float32Array<ArrayBuffer> {
  const table = new Float32Array(SURFACE_LONGITUDES * SURFACE_LATITUDES),
    single = grain(g);
  for (let i = 0; i < SURFACE_LONGITUDES / 2; i++) {
    const u = Math.min(1 - INSIDE, Math.max(INSIDE, i / (SURFACE_LONGITUDES - 1)));
    const longitude = g - Math.PI / 2 + u * (Math.PI - g); // from the observer, toward the Sun
    for (let j = 0; j < SURFACE_LATITUDES; j++) {
      const c = Math.cos((Math.min(1 - INSIDE, j / (SURFACE_LATITUDES - 1)) * Math.PI) / 2);
      table[i * SURFACE_LATITUDES + j] = table[(SURFACE_LONGITUDES - 1 - i) * SURFACE_LATITUDES + j] =
        overLommelSeeliger(c * Math.cos(longitude - g), c * Math.cos(longitude), g, single);
    }
  }
  return table;
}

/** The same for light from the observer's own direction (earthshine), over the angle from the disc's centre to its limb. */
export const lunarFacingTable = Float32Array.from({ length: SURFACE_FACING }, (_, i) => {
  const mu = Math.cos((Math.min(1 - INSIDE, i / (SURFACE_FACING - 1)) * Math.PI) / 2);
  return overLommelSeeliger(mu, mu, 0);
});

/** The table's row at one latitude (radians), into `row`: the disc's integral goes along the light's direction. */
export function surfaceRowInto(row: Float64Array, table: Float32Array, latitude: number) {
  const v = (Math.abs(latitude) / (Math.PI / 2)) * (SURFACE_LATITUDES - 1),
    j = Math.min(SURFACE_LATITUDES - 2, Math.floor(v)),
    t = v - j;
  for (let i = 0; i < SURFACE_LONGITUDES; i++) {
    const k = i * SURFACE_LATITUDES + j;
    row[i] = table[k]! + t * (table[k + 1]! - table[k]!);
  }
}

/** Linear between equally spaced nodes over 0…1. */
export function between(nodes: ArrayLike<number>, x: number) {
  const u = Math.min(1, Math.max(0, x)) * (nodes.length - 1),
    i = Math.min(nodes.length - 2, Math.floor(u));
  return nodes[i]! + (u - i) * (nodes[i + 1]! - nodes[i]!);
}
