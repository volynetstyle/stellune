// Changes the tables of scattered light in this copy of the tree: one thing at a time, or several joined by '+'.
//
//   node --experimental-strip-types lab/time-scrub/variant.mts <name>
import { readFileSync, writeFileSync } from 'node:fs';

const put = (file: string, from: string, to: string) => {
  const text = readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  if (text.split(from).length !== 2) throw new Error(`${file}: '${from}' does not stand there once`);
  writeFileSync(file, text.replace(from, () => to));
};
const LUT = 'src/render/shaders/lut.wgsl',
  AIR = 'src/render/shaders/atmosphere.wgsl',
  TABLES = 'src/render/atmosphere.ts';
const numbers = (n: number[]) => `Rule(${n.map((v) => v + 'u').join(', ')})`;
const first = (...n: number[]) => put(LUT, `return ${numbers([8, 16, 16, 48])}`, `return ${numbers(n)}`),
  others = (...n: number[]) => put(LUT, `return ${numbers([6, 10, 8, 24])}`, `return ${numbers(n)}`),
  parts = (all: string) => put(TABLES, 'const AT_ONCE = [1, 4, 4, 4];', `const AT_ONCE = ${all};`);
const changes: Record<string, () => void> = {
  now: () => {},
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
