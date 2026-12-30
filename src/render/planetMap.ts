// The map of a planet's surface (public/textures, tools/build-planet-maps.mts) as the points pass reads it: an image by latitude
// and longitude, made into the faces of a cube, which has no poles where texels crowd. Red, green and blue are what a place
// reflects of X, Y and Z, coded as sRGB, relative: no place, channel or planet can be compared with another by them.
import type { Pattern } from '../physics/planetSurface.ts';

export interface PlanetImage {
  /** Texels along an edge of the cube. */
  face: number;
  /** tan(latitude in the image) over tan(latitude on the sphere that the pole's axis is stretched to). */
  stretch: number;
  /** V′ of a place from its X, Y, Z. */
  scotopic: readonly [number, number, number];
}
export interface CubeLevel {
  layer: number;
  width: number;
  height: number;
  /** rgba8unorm-srgb texels. */
  data: Uint8Array<ArrayBuffer>;
}

const linear = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});
/** The code of a linear value, by 4096 steps of its square root, which are fine where the codes are. */
const coded = Uint8Array.from({ length: 4097 }, (_, i) => {
  const v = (i / 4096) ** 2;
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
});

/** Direction of a place of a face, its coordinates from −1 to 1: the faces of WebGPU, +X −X +Y −Y +Z −Z. */
const FACES: readonly ((s: number, t: number) => readonly [number, number, number])[] = [
  (s, t) => [1, -t, -s],
  (s, t) => [-1, -t, s],
  (s, t) => [s, 1, t],
  (s, t) => [s, -1, -t],
  (s, t) => [s, -t, 1],
  (s, t) => [-s, -t, -1],
];

/** Cells of the pattern for the integral over the disc (planetSurface.ts). */
const CELLS = [96, 48] as const;

/** The six faces with their mips, and the pattern for the integral, from decoded RGBA bytes. Pure: it runs in a worker. */
export function planetLevels(
  rgba: ArrayLike<number>,
  width: number,
  height: number,
  { face, stretch, scotopic }: PlanetImage,
) {
  const levels: CubeLevel[] = [];
  for (let layer = 0; layer < 6; layer++) {
    let n = face,
      level = new Float32Array(n * n * 3);
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const [a, b, c] = FACES[layer]!((2 * x + 1) / n - 1, (2 * y + 1) / n - 1);
        const east = Math.atan2(b, a) / (2 * Math.PI),
          north = Math.atan((stretch * c) / Math.hypot(a, b)) / Math.PI;
        const u = (east - Math.floor(east)) * width - 0.5,
          v = Math.min(height - 1, Math.max(0, (0.5 - north) * height - 0.5));
        const i = Math.floor(u),
          j = Math.min(height - 2, Math.floor(v)),
          p = u - i,
          q = v - j;
        const left = 4 * ((i + width) % width),
          right = 4 * ((i + 1) % width),
          top = 4 * width * j,
          down = top + 4 * width,
          to = 3 * (n * y + x);
        for (let k = 0; k < 3; k++)
          level[to + k] =
            (1 - q) * ((1 - p) * linear[rgba[top + left + k]!]! + p * linear[rgba[top + right + k]!]!) +
            q * ((1 - p) * linear[rgba[down + left + k]!]! + p * linear[rgba[down + right + k]!]!);
      }
    for (;;) {
      const data = new Uint8Array(n * n * 4);
      for (let i = 0; i < n * n; i++) {
        for (let k = 0; k < 3; k++)
          data[4 * i + k] = coded[Math.round(4096 * Math.sqrt(Math.min(1, level[3 * i + k]!)))]!;
        data[4 * i + 3] = 255;
      }
      levels.push({ layer, width: n, height: n, data });
      if (n === 1) break;
      const half = n >> 1,
        next = new Float32Array(half * half * 3);
      for (let y = 0; y < half; y++)
        for (let x = 0; x < half; x++) {
          const at = 3 * (2 * y * n + 2 * x),
            to = 3 * (y * half + x);
          for (let k = 0; k < 3; k++)
            next[to + k] =
              (level[at + k]! + level[at + 3 + k]! + level[at + 3 * n + k]! + level[at + 3 * n + 3 + k]!) / 4;
        }
      level = next;
      n = half;
    }
  }
  const [columns, rows] = CELLS,
    data = new Float32Array(columns * rows * 4),
    count = new Uint32Array(columns * rows);
  // A row of cells reaches over several of the image, also where the image is the coarser of the two.
  const fine = Math.max(1, Math.ceil((4 * rows) / height)),
    across = Math.max(1, Math.ceil((4 * columns) / width));
  for (let y = 0; y < height * fine; y++) {
    const from = Math.floor(y / fine),
      latitude = Math.PI * (0.5 - (y + 0.5) / (height * fine)),
      sphere = Math.atan(Math.tan(latitude) / stretch),
      row = Math.min(rows - 1, Math.floor((0.5 - sphere / Math.PI) * rows));
    for (let x = 0; x < width * across; x++) {
      const cell = row * columns + Math.floor((x * columns) / (width * across)),
        at = 4 * (from * width + Math.floor(x / across));
      for (let k = 0; k < 3; k++) data[4 * cell + k]! += linear[rgba[at + k]!]!;
      count[cell]!++;
    }
  }
  for (let i = 0; i < columns * rows; i++) {
    const n = Math.max(1, count[i]!);
    for (let k = 0; k < 3; k++) data[4 * i + k]! /= n;
    data[4 * i + 3] = scotopic[0] * data[4 * i]! + scotopic[1] * data[4 * i + 1]! + scotopic[2] * data[4 * i + 2]!;
  }
  const pattern: Pattern = { width: columns, height: rows, data };
  return { levels, pattern };
}
