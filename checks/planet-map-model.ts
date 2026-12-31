// An observer of a planet with a map of its surface: the judge of checks/planet-maps.mts. Every ray is followed in
// Float64 to the spheroid and to the plane of the rings, the map is read from its own file by latitude and longitude, and
// the light is gathered through the pixel integral of the detector's profile. It shares with the renderer the files, the
// law of reflection as it is written in spec/planets.md, and the light of a flat layer (ringLight, tests/planet-surface.test.ts):
// neither its cube, nor the places at which it gathers a pixel, nor its integral over the disc.
import { readFileSync } from 'node:fs';
import type { PlanetName } from '../src/astro/bodies.ts';
import { spotLongitude } from '../src/astro/redSpot.ts';
import { dot, mul, scale, type Vec3 } from '../src/astro/vec.ts';
import { PLANET_MAPS, SATURN_RINGS } from '../src/physics/planetMapData.ts';
import { ringLight, ringSurge } from '../src/physics/planetSurface.ts';
import { seenBy, type Shot } from './observer-model.ts';
import { fromAvif } from '../tools/avif.mts';
import { profile } from './surface-oracle.ts';

export interface MappedCase {
  name: string;
  planet: PlanetName;
  t: string;
  /** Radius on the target, pixels. */
  radius: number;
  instrument?: number;
  /** The rings are thinner than a pixel where they show beyond the pole. */
  thin?: true;
}
const file = (id: string) => new URL('../public/' + id, import.meta.url);
const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** What the rings let through at a slant, and what they return, by the distance from the axis. */
function ringsAt(sun: number, eye: number, phase: number) {
  const { inner, outer, depths, depthUnit, albedoUnit } = SATURN_RINGS,
    bytes = readFileSync(file(SATURN_RINGS.file)),
    places = (bytes.length / 2 - depths) / 4,
    number = (i: number) => bytes.readUInt16LE(2 * i),
    surge = ringSurge(phase),
    sunward = eye < 0 ? -sun : sun;
  const between = (count: number, r: number, value: (i: number) => number) => {
    const x = ((r - inner) / (outer - inner)) * count - 0.5,
      i = Math.min(count - 2, Math.max(0, Math.floor(x))),
      t = Math.min(1, Math.max(0, x - i));
    return value(i) * (1 - t) + value(i + 1) * t;
  };
  const depth = (r: number) => (r < inner || r > outer ? 0 : between(depths, r, (i) => number(i) * depthUnit));
  return {
    through: (r: number, slant: number) => Math.exp(-depth(r) / Math.abs(slant)),
    light(out: Float64Array, r: number) {
      const one = r < inner || r > outer ? 0 : surge * ringLight(depth(r), sunward, Math.abs(eye));
      for (let c = 0; c < 4; c++)
        out[c] = one && one * between(places, r, (i) => number(depths + 4 * i + c) * albedoUnit);
    },
  };
}

export async function judge(label: string, c: MappedCase, shot: Shot & { tdbSec: number }) {
  const { pixels, width, height } = shot,
    { scene, centre, beam, omega, fwhm, elevation } = seenBy(c, shot),
    { r, alpha, reach, flat } = scene;
  const map = PLANET_MAPS[c.planet]!,
    { data, ...info } = await fromAvif(readFileSync(file(map.file)));
  const body = (v: Vec3) => mul(scene.enuToBody, v),
    ahead = body(scene.direction),
    sun = body(scene.toSun),
    right = scale(body(scene.right), 1 / r),
    up = scale(body(scene.up), 1 / r);
  const turn = map.spot === undefined ? 0 : spotLongitude(shot.tdbSec / 86400) - map.spot;
  const ringed = c.planet === 'saturn',
    phase = (Math.acos(-dot(ahead, sun)) * 180) / Math.PI,
    rings = ringed ? ringsAt(sun[2], -ahead[2], phase) : undefined,
    wide = ringed ? SATURN_RINGS.outer : 1;

  const q = 1 / (flat * flat),
    A = ahead[0] ** 2 + ahead[1] ** 2 + q * ahead[2] ** 2,
    S = sun[0] ** 2 + sun[1] ** 2 + q * sun[2] ** 2;
  const seen = new Float64Array(4),
    ringSeen = new Float64Array(4),
    globe = new Float64Array(4);
  /** The light at a place of the image: of the globe alone into `globe`, of the globe and the rings as seen into the
   *  others. */
  const look = (x: number, y: number) => {
    globe.fill(0);
    seen.fill(0);
    ringSeen.fill(0);
    const px = x * right[0] + y * up[0],
      py = x * right[1] + y * up[1],
      pz = x * right[2] + y * up[2];
    const B = px * ahead[0] + py * ahead[1] + q * pz * ahead[2],
      D = B * B - A * (px * px + py * py + q * pz * pz - 1);
    const plane = -pz / ahead[2];
    let front = Infinity;
    if (D > 0) {
      front = (-B - Math.sqrt(D)) / A;
      const X = px + front * ahead[0],
        Y = py + front * ahead[1],
        Z = pz + front * ahead[2],
        n = Math.sqrt(X * X + Y * Y + q * Z * (q * Z)),
        sunward = (X * sun[0] + Y * sun[1] + q * Z * sun[2]) / n,
        eyeward = -(X * ahead[0] + Y * ahead[1] + q * Z * ahead[2]) / n;
      if (sunward > 0) {
        // The file: from 0° E eastward, from the north down.
        const latitude = Math.atan((map.stretch * (Z / flat)) / Math.hypot(X, Y)),
          east = (Math.atan2(Y, X) + turn) / (2 * Math.PI),
          u = (east - Math.floor(east)) * info.width - 0.5,
          v = Math.min(info.height - 1, Math.max(0, (0.5 - latitude / Math.PI) * info.height - 0.5));
        const i = Math.floor(u),
          j = Math.min(info.height - 2, Math.floor(v)),
          a = u - i,
          b = v - j,
          w = (i + info.width) % info.width,
          e = (i + 1) % info.width;
        const code = (row: number, column: number, k: number) => linear[data[4 * (row * info.width + column) + k]!]!;
        let let0 = 1;
        if (rings) {
          if (plane < front) let0 *= rings.through(Math.hypot(px + plane * ahead[0], py + plane * ahead[1]), ahead[2]);
          const f = -Z / sun[2];
          if (f > 0) let0 *= rings.through(Math.hypot(X + f * sun[0], Y + f * sun[1]), sun[2]);
        }
        const xyz = [0, 1, 2].map(
          (k) =>
            (1 - b) * ((1 - a) * code(j, w, k) + a * code(j, e, k)) +
            b * ((1 - a) * code(j + 1, w, k) + a * code(j + 1, e, k)),
        );
        for (let k = 0; k < 4; k++) {
          const value =
            k < 3 ? xyz[k]! : map.scotopic[0] * xyz[0]! + map.scotopic[1] * xyz[1]! + map.scotopic[2] * xyz[2]!;
          // The law of Y to the limb, and the colour as far as it was measured.
          const m = 0.5 * (sunward + eyeward);
          globe[k] =
            value * sunward * m ** (2 * map.law[1] - 2) * Math.max(m, 0.25) ** (2 * (map.law[k]! - map.law[1]));
          seen[k] = globe[k]! * let0;
        }
      }
    }
    if (rings && plane < front) {
      const X = px + plane * ahead[0],
        Y = py + plane * ahead[1],
        toward = X * sun[0] + Y * sun[1];
      // Not where the globe stands before the Sun.
      if (!(toward < 0 && toward * toward > S * (X * X + Y * Y - 1))) rings.light(ringSeen, Math.hypot(X, Y));
    }
  };

  // The image in cells, some to a pixel, and their sums over blocks for the wings of the profile.
  const fine = Math.max(2, Math.min(16, Math.round(160 / r))),
    block = fine * Math.max(1, Math.round(r / 30)),
    half = Math.ceil((wide * r * fine + 2) / block) * block,
    side = 2 * half;
  const cells = new Float64Array(4 * side * side),
    ringCells = ringed ? new Float64Array(4 * side * side) : undefined,
    bare = [0, 0, 0, 0],
    whole = [0, 0, 0, 0],
    whiteRings = [0, 0, 0, 0];
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      look((x + 0.5 - half) / fine, (y + 0.5 - half) / fine);
      const at = 4 * (y * side + x);
      for (let k = 0; k < 4; k++) {
        bare[k]! += globe[k]!;
        whole[k]! += cells[at + k] = seen[k]!;
        if (ringCells) whiteRings[k]! += ringCells[at + k] = ringSeen[k]!;
      }
    }
  // The mean of the bare globe's disc is its albedo, against which the rings are measured. The two together are the magnitude.
  const disc = Math.PI * r * r * fine * fine * flat * Math.sqrt(A),
    albedo = ringed ? SATURN_RINGS.globe : ([1, 1, 1, 1] as const),
    share = (albedo[1] * disc) / ((albedo[1] * disc * whole[1]!) / bare[1]! + whiteRings[1]!);
  const total = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++)
    for (let i = k; i < cells.length; i += 4) {
      cells[i] = share * (cells[i]! / bare[k]! + (ringCells ? ringCells[i]! / (albedo[k]! * disc) : 0));
      total[k]! += cells[i]!;
    }
  const blocks = side / block,
    coarse = new Float64Array(4 * blocks * blocks);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++)
      for (let k = 0; k < 4; k++)
        coarse[4 * (Math.floor(y / block) * blocks + Math.floor(x / block)) + k]! += cells[4 * (y * side + x) + k]!;

  const K = profile(alpha, reach),
    NEAR = Math.ceil((8 * alpha * fine) / block);
  const expected = [0, 0, 0, 0];
  const pixel = (dx: number, dy: number) => {
    expected.fill(0);
    const bx = Math.floor((dx * fine + half) / block),
      by = Math.floor((dy * fine + half) / block);
    for (let j = 0; j < blocks; j++)
      for (let i = 0; i < blocks; i++) {
        const near = Math.abs(i - bx) <= NEAR && Math.abs(j - by) <= NEAR,
          step = near ? 1 : block,
          from = near ? cells : coarse,
          row = near ? side : blocks;
        if (!near && !coarse[4 * (j * blocks + i) + 1]) continue;
        for (let y = (j * block) / step; y < ((j + 1) * block) / step; y++)
          for (let x = (i * block) / step; x < ((i + 1) * block) / step; x++) {
            const at = 4 * (y * row + x);
            if (!from[at + 1]) continue;
            const w = K(dx - ((x + 0.5) * step - half) / fine, dy - ((y + 0.5) * step - half) / fine);
            for (let k = 0; k < 4; k++) expected[k]! += from[at + k]! * w;
          }
      }
  };

  // Pixels spread evenly over the planet and just beyond its edges.
  const off = [0, 0, 0, 0],
    sum = [0, 0, 0, 0],
    drawn = [0, 0, 0, 0];
  let worst = { at: 0, x: 0, y: 0 },
    count = 0;
  const spanX = Math.min(width - 2, 2 * (wide * r + 4)),
    spanY = Math.min(height - 2, 2 * (wide * r + 4));
  for (let i = 0; i < 700; i++) {
    const x = Math.floor(centre[0] + (((i + 0.5) * 0.7548776662466927) % 1) * spanX - spanX / 2),
      y = Math.floor(centre[1] + (((i + 0.5) * 0.5698402909980532) % 1) * spanY - spanY / 2);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    pixel(x + 0.5 - centre[0], centre[1] - y - 0.5);
    count++;
    for (let k = 0; k < 4; k++) {
      const value = ((pixels[4 * (y * width + x) + k]! / shot.exposure) * omega) / beam[k]!;
      const e = Math.abs(value - expected[k]!);
      off[k]! += e;
      sum[k]! += expected[k]!;
      drawn[k]! += value;
      if (k === 1 && e > worst.at) worst = { at: e, x: (x + 0.5 - centre[0]) / r, y: (centre[1] - y - 0.5) / r };
    }
  }
  const row = {
    name: label,
    elevation,
    r,
    fwhm,
    phase,
    pixels: count,
    l1: off[1]! / sum[1]!,
    channels: Math.max(...off.map((v, k) => v / sum[k]!)),
    flux: Math.max(...drawn.map((v, k) => Math.abs(v / sum[k]! - 1))),
    total,
    worst: { ...worst, at: (worst.at * count) / sum[1]! },
  };
  const said = `${label.padEnd(26)} r ${r.toFixed(1).padStart(6)} px  phase ${phase.toFixed(1)}°  L1 of Y ${(100 * row.l1).toFixed(2)} %, of the worst channel ${(100 * row.channels).toFixed(2)} %, light ${(100 * row.flux).toFixed(2)} %, worst pixel ${row.worst.at.toFixed(3)} of the mean at ${worst.x.toFixed(2)}, ${worst.y.toFixed(2)}`;
  return { row, said };
}
