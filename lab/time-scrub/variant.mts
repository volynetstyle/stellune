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
const numbers = (n: number[]) => `Rule(${n.map((v) => v + 'u').join(', ')})`;
const first = (...n: number[]) => put(LUT, `return ${numbers([8, 16, 16, 32])}`, `return ${numbers(n)}`),
  others = (...n: number[]) => put(LUT, `return ${numbers([6, 10, 8, 24])}`, `return ${numbers(n)}`),
  parts = (all: string) => put(TABLES, 'const AT_ONCE = [1, 4, 4, 4];', `const AT_ONCE = ${all};`);
const changes: Record<string, () => void> = {
  now: () => {},
  /** The tables as they were on master (6928f95e). */
  before: () => {
    for (const name of ['lut', 'atmosphere'])
      copyFileSync(`lab/time-scrub/before/${name}.wgsl`, `src/render/shaders/${name}.wgsl`);
    parts('[4, 4, 4, 4]');
  },
  first24: () => first(8, 16, 16, 24),
  first64: () => first(8, 16, 16, 64),
  firstFewer: () => first(6, 10, 16, 32),
  firstHalf: () => first(8, 16, 8, 32),
  others16: () => others(6, 10, 8, 16),
  others48: () => others(6, 10, 8, 48),
  othersMore: () => others(8, 16, 8, 24),
  othersRound: () => others(6, 10, 16, 24),
  /** The light of a step where the middle of its air is, not of its length. */
  weighed: () =>
    put(
      LUT,
      'let pos = origin + dir * (tPrev + 0.5 * dt);',
      'let pos = origin + dir * (tPrev + dt * clamp(0.5 + log(max(after.rayleigh, 1e-20) / max(before.rayleigh, 1e-20)) / 12.0, 0.3, 0.7));',
    ),
  fourth: () => {
    put(AIR, 'return sqrt(sqrt(sqrt(max(light, vec4f(0.0)))));', 'return sqrt(sqrt(max(light, vec4f(0.0))));');
    put(AIR, 'return fourth * fourth;', 'return fourth;');
  },
  /** Straight lines between azimuths in their cosine. */
  cosine: () => {
    put(AIR, 'let x = acos(clamp((nu - mu * muS) / across, -1.0, 1.0)) / PI * f32(DENSITY_PHI - 1u);', 'let turned = clamp((nu - mu * muS) / across, -1.0, 1.0);\n  let x = acos(turned) / PI * f32(DENSITY_PHI - 1u);');
    put(AIR, 'return unrooted(mix(a, b, x - i));', 'let near = cos(PI * i / f32(DENSITY_PHI - 1u));\n  let far = cos(PI * (i + 1.0) / f32(DENSITY_PHI - 1u));\n  return unrooted(mix(a, b, clamp((near - turned) / (near - far), 0.0, 1.0)));');
  },
  suns: () => {
    put(AIR, 'const DENSITY_MUS = 64u;', 'const DENSITY_MUS = 128u;');
    put(TABLES, 'muS: 64,', 'muS: 128,');
  },
  finest: () => {
    changes.suns!();
    first(8, 16, 16, 64);
    others(8, 16, 16, 48);
    parts('[1, 1, 1, 1]');
  },
};
for (const name of process.argv[2]!.split('+')) changes[name]!();
