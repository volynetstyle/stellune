// The eye's white at every place of a frame against the model, in Float64 on every pixel (retina.ts): the judge of
// checks/white.mts, which draws the next frames meanwhile (pool.ts).
import { PARTS, placesGains } from './retina.ts';

export interface Shot {
  size: number;
  /** XYZV of every pixel, cd/m². */
  light: Float32Array;
  state: number[];
  rods: boolean;
  altitude: number;
  whites: { columns: number; rows: number; cell: number; gains: Float32Array };
  disc?: { x: number; y: number; radius: number };
}
/** The frame's map of whites, and others in its place, against the model on every pixel of the frame, `pixel` degrees wide. */
export function compare(shot: Shot, pixel: number, instead: Shot['whites'][] = []) {
  const { size: n, light: pixels, state: s, rods, disc } = shot;
  const channel = (k: number) => {
    const out = new Float64Array(n * n);
    for (let i = 0; i < out.length; i++) out[i] = Math.max(0, pixels[4 * i + k]!);
    return out;
  };
  const light = [channel(0), channel(1), channel(2), channel(3)] as const;
  const model = placesGains(
    light,
    n,
    { share: s[38]!, xyz: s.slice(42, 45), photopic: s[45]!, scotopic: s[46]! },
    rods,
    pixel,
  );
  // Well inside the disc, and bright all around: a phase has a dark side.
  const margin = disc ? Math.min(8, disc.radius / 3) : 0;
  const inside = (x: number, y: number) => !!disc && Math.hypot(x + 0.5 - disc.x, y + 0.5 - disc.y) < disc.radius;
  const peak = light[1].reduce((a, v, i) => (disc && !inside(i % n, Math.floor(i / n)) ? a : Math.max(a, v)), 0);
  const judge = ({ columns, rows, cell, gains }: Shot['whites']) => {
    const misses: [miss: number, x: number, y: number][] = [],
      face: number[][] = [];
    let onFace = 0;
    /** The pixels at the centre of a cell, two of them when it lies between pixels. The frame cuts the last cell. */
    const centre = (i: number) => {
      const twice = i * cell + Math.min(n, (i + 1) * cell) - 1;
      return [Math.floor(twice / 2), Math.ceil(twice / 2)] as const;
    };
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < columns; x++) {
        const here = Array.from(gains.subarray(4 * (y * columns + x), 4 * (y * columns + x) + 3)),
          px = centre(x),
          py = centre(y);
        const near = py.flatMap((j) => px.map((i) => model.gains[j * n + i]!));
        // The memory is the state's own: it has not settled on a frame that has just been turned.
        const want = [0, 1, 2].map(
          (k) => near.reduce((sum, g) => sum + g[k]!, 0) / near.length + PARTS.slow * (s[35 + k]! - model.memory[k]!),
        );
        const miss = Math.max(...here.map((g, k) => Math.abs(g / want[k]! - 1)));
        misses.push([miss, px[1], py[1]]);
        if (
          [
            [0, 0],
            [-margin, 0],
            [margin, 0],
            [0, -margin],
            [0, margin],
          ].every(([dx, dy]) => {
            const i = Math.round(px[1] + dx!),
              j = Math.round(py[1] + dy!);
            return inside(i, j) && (i < 0 || j < 0 || i >= n || j >= n || light[1][j * n + i]! > peak / 10);
          })
        ) {
          face.push(here);
          onFace = Math.max(onFace, miss);
        }
      }
    misses.sort((a, b) => a[0] - b[0]);
    const [, x, y] = misses.at(-1) ?? [0, 0, 0];
    /** `misses` the least first, `adapted`: to what luminance the model adapts where they are worst. */
    return { misses, adapted: model.luminance[y * n + x]!, face, onFace };
  };
  return {
    peak,
    memory: Array.from(model.memory),
    centre: Array.from(model.gains[(n >> 1) * n + (n >> 1)]!),
    corner: Array.from(model.gains[0]!),
    own: judge(shot.whites),
    instead: instead.map(judge),
  };
}
