// Changes one thing of the tables of scattered light, in this copy of the tree. The study of 25 December 2026
// (lab/twilight) tried orders, harmonics, heights, suns, views and steps, and never the directions from the horizon to the
// zenith that a point of the air is lit from: ten above its horizon, six below.
//
//   node --experimental-strip-types lab/time-scrub/variant.mts <name>
import { readFileSync, writeFileSync } from 'node:fs';

const put = (file: string, from: string, to: string) => {
  const text = readFileSync(file, 'utf8');
  if (text.split(from).length !== 2) throw new Error(`${file}: '${from}' does not stand there once`);
  writeFileSync(file, text.replace(from, () => to));
};
const LUT = 'src/render/shaders/lut.wgsl',
  AIR = 'src/render/shaders/atmosphere.wgsl',
  TABLES = 'src/render/atmosphere.ts';
const changes: Record<string, () => void> = {
  /** Twice as many directions, half of them within `near` of the horizon, in the cosine of the zenith angle. */
  zenith: () => {
    put(LUT, 'const FIELD_MU_GROUND = 6u;', 'const FIELD_MU_GROUND = 12u;');
    put(LUT, 'const FIELD_MU_SKY = 10u;', 'const FIELD_MU_SKY = 20u;');
    put(
      LUT,
      `    let n = gaussLegendre(a, 6u);
    mu = 0.5 * (muH - 1.0) + 0.5 * (muH + 1.0) * n.x;
    weight = 0.5 * (muH + 1.0) * n.y;`,
      `    let n = gaussLegendre(a % 6u, 6u);
    let near = min(0.15, 0.5 * (muH + 1.0));
    let lo = select(-1.0, muH - near, a >= 6u);
    let hi = select(muH - near, muH, a >= 6u);
    mu = 0.5 * (lo + hi) + 0.5 * (hi - lo) * n.x;
    weight = 0.5 * (hi - lo) * n.y;`,
    );
    put(
      LUT,
      `    let n = gaussLegendre(a - FIELD_MU_GROUND, 10u);
    mu = 0.5 * (1.0 + muH) + 0.5 * (1.0 - muH) * n.x;
    weight = 0.5 * (1.0 - muH) * n.y;`,
      `    let k = a - FIELD_MU_GROUND;
    let n = gaussLegendre(k % 10u, 10u);
    let lo = select(muH, muH + 0.15, k >= 10u);
    let hi = select(muH + 0.15, 1.0, k >= 10u);
    mu = 0.5 * (lo + hi) + 0.5 * (hi - lo) * n.x;
    weight = 0.5 * (hi - lo) * n.y;`,
    );
  },
  steps: () => put(LUT, 'const FIELD_STEPS = 24u;', 'const FIELD_STEPS = 64u;'),
  suns: () => {
    put(AIR, 'const DENSITY_MUS = 64u;', 'const DENSITY_MUS = 128u;');
    put(TABLES, 'muS: 64,', 'muS: 128,');
  },
  heights: () => {
    put(AIR, 'const DENSITY_R = 32u;', 'const DENSITY_R = 64u;');
    put(TABLES, 'r: 32 }', 'r: 64 }');
  },
};
for (const name of process.argv[2]!.split('+')) if (name !== 'now') changes[name]!();
