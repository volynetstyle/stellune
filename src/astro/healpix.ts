// HEALPix in the nested scheme (Górski et al. 2005, ApJ 622, 759): the one spatial index of Stellune's sky data.
// The star survey is tiled by it, the atlas layers are bucketed by it, and a Gaia source_id carries its pixel.
import type { Vec3 } from './vec.ts';

const JRLL = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4];
const JPLL = [1, 3, 5, 7, 0, 2, 4, 6, 1, 3, 5, 7];

/** Number of pixels at an order: 12·4^order. */
export const pixels = (order: number) => 12 * 4 ** order;

/** Spreads the low 16 bits of x to the even bit positions. */
function spread(x: number) {
  x &= 0xffff;
  x = (x | (x << 8)) & 0x00ff00ff;
  x = (x | (x << 4)) & 0x0f0f0f0f;
  x = (x | (x << 2)) & 0x33333333;
  return (x | (x << 1)) & 0x55555555;
}
/** Gathers the even bit positions of x into its low 16 bits. */
function gather(x: number) {
  x &= 0x55555555;
  x = (x | (x >>> 1)) & 0x33333333;
  x = (x | (x >>> 2)) & 0x0f0f0f0f;
  x = (x | (x >>> 4)) & 0x00ff00ff;
  return (x | (x >>> 8)) & 0x0000ffff;
}

/** The nested pixel of order ≤ 15 containing the unit vector u. */
export function pixelOf(order: number, u: Vec3): number {
  const nside = 2 ** order;
  const z = u[2] / Math.hypot(u[0], u[1], u[2]);
  const za = Math.abs(z);
  let tt = Math.atan2(u[1], u[0]) / (Math.PI / 2);
  if (tt < 0) tt += 4;
  if (tt >= 4) tt -= 4;
  let face: number, ix: number, iy: number;
  if (za <= 2 / 3) {
    const t1 = nside * (0.5 + tt),
      t2 = nside * z * 0.75;
    const jp = Math.floor(t1 - t2),
      jm = Math.floor(t1 + t2);
    const ifp = Math.floor(jp / nside),
      ifm = Math.floor(jm / nside);
    face = ifp === ifm ? ifp | 4 : ifp < ifm ? ifp : ifm + 8;
    ix = jm & (nside - 1);
    iy = nside - (jp & (nside - 1)) - 1;
  } else {
    const ntt = Math.min(3, Math.floor(tt));
    const tp = tt - ntt;
    // 1 − |z| from the components, without the cancellation of 1 − z near the poles.
    const tmp =
      nside * Math.sqrt((3 * ((u[0] * u[0] + u[1] * u[1]) / (u[0] * u[0] + u[1] * u[1] + u[2] * u[2]))) / (1 + za));
    const jp = Math.min(nside - 1, Math.floor(tp * tmp)),
      jm = Math.min(nside - 1, Math.floor((1 - tp) * tmp));
    if (z > 0) {
      face = ntt;
      ix = nside - jm - 1;
      iy = nside - jp - 1;
    } else {
      face = ntt + 8;
      ix = jp;
      iy = jm;
    }
  }
  return face * nside * nside + spread(ix) + 2 * spread(iy);
}

/** Centre of a nested pixel, ICRS unit vector. */
export function pixelCentre(order: number, pixel: number): Vec3 {
  const nside = 2 ** order,
    npface = nside * nside;
  const face = Math.floor(pixel / npface);
  const rest = pixel - face * npface;
  const ix = gather(rest),
    iy = gather(rest >>> 1);
  const jr = JRLL[face]! * nside - ix - iy - 1;
  let nr: number, z: number, shift: number;
  if (jr < nside) {
    nr = jr;
    z = 1 - (nr * nr) / (3 * npface);
    shift = 0;
  } else if (jr > 3 * nside) {
    nr = 4 * nside - jr;
    z = (nr * nr) / (3 * npface) - 1;
    shift = 0;
  } else {
    nr = nside;
    z = ((2 * nside - jr) * 2) / (3 * nside);
    shift = (jr - nside) & 1;
  }
  let jp = (JPLL[face]! * nr + ix - iy + 1 + shift) / 2;
  if (jp > 4 * nside) jp -= 4 * nside;
  if (jp < 1) jp += 4 * nside;
  const phi = ((jp - (shift + 1) / 2) * Math.PI) / 2 / nr;
  const s = Math.sqrt((1 - z) * (1 + z));
  return [s * Math.cos(phi), s * Math.sin(phi), z];
}

/** The largest angle (rad) from a pixel's centre to any point of it: 0.8411 at order 0 (healpy's max_pixrad), and
 *  below 1.06/nside at every finer order (measured), bounded here by 1.1/nside. */
export const pixelRadius = (order: number) => (order ? 1.1 / 2 ** order : 0.8411);

/** The pixels of an order that may intersect the cap of `radius` (rad) around u: every one that does, and a few
 *  neighbours, found by descending from the base pixels through those whose bound reaches the cap. */
export function pixelsNear(order: number, u: Vec3, radius: number): number[] {
  const found: number[] = [];
  const visit = (o: number, pixel: number) => {
    const c = pixelCentre(o, pixel);
    const cross = Math.hypot(u[1] * c[2] - u[2] * c[1], u[2] * c[0] - u[0] * c[2], u[0] * c[1] - u[1] * c[0]);
    if (Math.atan2(cross, u[0] * c[0] + u[1] * c[1] + u[2] * c[2]) > radius + pixelRadius(o)) return;
    if (o === order) found.push(pixel);
    else for (let k = 0; k < 4; k++) visit(o + 1, pixel * 4 + k);
  };
  for (let pixel = 0; pixel < 12; pixel++) visit(0, pixel);
  return found;
}

/** Every Gaia source_id carries its level-12 HEALPix pixel in the bits above 2³⁵ (Gaia DR4 documentation). */
export const gaiaPixel = (id: bigint) => Number(id >> 35n);
