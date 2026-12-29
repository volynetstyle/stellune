// Changes the tables of scattered light in this copy of the tree: one thing at a time, or several joined by '+'.
//
//   node --experimental-strip-types lab/time-scrub/variant.mts <name>
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';

const put = (file: string, from: string, to: string) => {
  const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  if (text.split(from).length !== 2) throw new Error(`${file}: '${from}' does not stand there once`);
  writeFileSync(file, text.replace(from, () => to));
};
const LUT = 'src/render/shaders/lut.wgsl',
  AIR = 'src/render/shaders/atmosphere.wgsl',
  TABLES = 'src/render/atmosphere.ts';
const nodes = (to: string) =>
  put(
    LUT,
    `  if (ground) { n = gaussLegendre(a, 6u); } else { n = gaussLegendre(a - FIELD_MU_GROUND, 10u); }
  let t = 0.5 + 0.5 * n.x;
  let span = select(1.0 - muH, -(1.0 + muH), ground);
  return vec2f(muH + span * t * t, abs(span) * t * n.y);`,
    to,
  );
const changes: Record<string, () => void> = {
  now: () => {},
  /** The tables as they were on master (6928f95e). */
  before: () => {
    for (const name of ['lut', 'atmosphere'])
      copyFileSync(`lab/time-scrub/before/${name}.wgsl`, `src/render/shaders/${name}.wgsl`);
  },
  /** Twice as many directions, as far as there is room for them in a workgroup. */
  nodes: () => {
    put(LUT, 'const FIELD_MU_GROUND = 6u;', 'const FIELD_MU_GROUND = 12u;');
    put(LUT, 'const FIELD_MU_SKY = 10u;', 'const FIELD_MU_SKY = 20u;');
    nodes(`  var upper = 0.0;
  if (ground) { n = gaussLegendre(a % 6u, 6u); upper = f32(a / 6u); }
  else { let k = a - FIELD_MU_GROUND; n = gaussLegendre(k % 10u, 10u); upper = f32(k / 10u); }
  let t = 0.5 * (upper + 0.5 + 0.5 * n.x);
  let span = select(1.0 - muH, -(1.0 + muH), ground);
  return vec2f(muH + span * t * t, 0.5 * abs(span) * t * n.y);`);
  },
  /** Nodes that do not crowd at the horizon. */
  evenly: () =>
    nodes(`  if (ground) { n = gaussLegendre(a, 6u); } else { n = gaussLegendre(a - FIELD_MU_GROUND, 10u); }
  let span = select(1.0 - muH, -(1.0 + muH), ground);
  return vec2f(muH + span * (0.5 + 0.5 * n.x), 0.5 * abs(span) * n.y);`),
  /** Steps that crowd at the point where the light is gathered. */
  onward: () =>
    put(LUT, 'let lowest = select(clamp(-r * mu, 0.0, seg.x), seg.x, seg.y > 0.5);', 'let lowest = 0.0;'),
  azimuths: () => put(LUT, 'const FIELD_PHI = 8u;', 'const FIELD_PHI = 16u;'),
  /** Together with azimuths: eight of them do not tell the twelfth harmonic from the fourth. */
  harmonics: () => {
    put(LUT, 'const SH_L = 8u;', 'const SH_L = 12u;');
    put(LUT, 'const TOGETHER = 64u;', 'const TOGETHER = 128u;');
    put(TABLES, 'const SH_L = 8;', 'const SH_L = 12;');
  },
  orders: () => put(TABLES, 'const ORDERS = 4;', 'const ORDERS = 6;'),
  steps: () => put(LUT, 'const FIELD_STEPS = 24u;', 'const FIELD_STEPS = 64u;'),
  steps16: () => put(LUT, 'const FIELD_STEPS = 24u;', 'const FIELD_STEPS = 16u;'),
  suns: () => {
    put(AIR, 'const DENSITY_MUS = 64u;', 'const DENSITY_MUS = 128u;');
    put(TABLES, 'muS: 64,', 'muS: 128,');
  },
  heights: () => {
    put(AIR, 'const DENSITY_R = 32u;', 'const DENSITY_R = 64u;');
    put(TABLES, 'r: 32 }', 'r: 64 }');
  },
  views: () => {
    put(AIR, 'const DENSITY_THETA = 32u;', 'const DENSITY_THETA = 64u;');
    put(TABLES, 'theta: 32,', 'theta: 64,');
  },
  eighth: () => {
    put(AIR, 'return sqrt(sqrt(max(light, vec4f(0.0))));', 'return sqrt(sqrt(sqrt(max(light, vec4f(0.0)))));');
    put(AIR, 'let square = root * root; return square * square;', 'let s = root * root; let q = s * s; return q * q;');
  },
};
for (const name of process.argv[2]!.split('+')) changes[name]!();
