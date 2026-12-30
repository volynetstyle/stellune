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
const FIRST = 'Rule(8u, 16u, 16u, 4u, 48u)',
  NEXT = 'Rule(6u, 10u, 8u, 2u, 24u)',
  PARTS = '\n  [1, 2],\n  [4, 1],\n  [4, 1],\n  [4, 1],\n';
const changes: Record<string, () => void> = {
  now: () => {},
  suns: () => {
    put(AIR, 'const DENSITY_MUS = 64u;', 'const DENSITY_MUS = 128u;');
    put(TABLES, 'muS: 64,', 'muS: 128,');
  },
  // What the software GPU of CI is lost over.
  /** A second between the last program and its first use. */
  pause: () =>
    put(
      TABLES,
      'this.p.nextOrder.begin()]);\n',
      'this.p.nextOrder.begin()]);\n      await new Promise((resolve) => setTimeout(resolve, 1000));\n',
    ),
  /** The first order in one part, as on master. */
  one: () => put(TABLES, PARTS, '\n  [4, 1],\n  [4, 1],\n  [4, 1],\n  [4, 1],\n'),
  /** As many directions and steps as master. */
  few: () => put(LUT, FIRST, 'Rule(8u, 8u, 8u, 4u, 24u)'),
  /** An azimuth for each invocation. */
  single: () => {
    put(LUT, FIRST, FIRST.replace('4u', '1u'));
    put(LUT, NEXT, NEXT.replace('2u', '1u'));
  },
  /** The heights of the source without sin, asin, exp and log. */
  grid: () => {
    put(AIR, 'fn muSUnit(muS: f32) -> f32 {\n', 'fn muSUnit(muS: f32) -> f32 {\n  if (true) { return 0.5 + 0.5 * muS; }\n');
    put(AIR, 'fn gridMuS(i: u32) -> f32 {\n', 'fn gridMuS(i: u32) -> f32 {\n  if (true) { return f32(i) / 31.5 - 1.0; }\n');
  },
  /** The light in the middle of a step. */
  middle: () => put(LUT, 'return clamp(0.5 + log(', 'if (true) { return 0.5; }\n  return clamp(0.5 + log('),
  /** No table of nodes in the shader. */
  nodes: () => put(LUT, 'let half = n / 2u;\n', 'if (true) { return vec2f((f32(i) + 0.5) / f32(n) * 2.0 - 1.0, 2.0 / f32(n)); }\n  let half = n / 2u;\n'),
  /** One workgroup, waited for, before all others. */
  warm: () => {
    put(TABLES, '    kept?: ArrayBuffer,\n', '    kept?: ArrayBuffer,\n    groups?: number,\n');
    put(TABLES, '(muS * r) / pieces, layers, air', 'groups ?? (muS * r) / pieces, groups ?? layers, air');
    put(
      TABLES,
      '      for (let i = 0; !tables || i < tables.parts.length; i++) {\n',
      `      if (!kept) {
        const { device } = this,
          first: Air['resources'][number][] = [],
          { parts, fields } = this.make(place, physics, first, undefined, undefined, 1);
        parts[0]![1]();
        await device.queue.onSubmittedWorkDone();
        for (const r of [...first, ...fields]) r.destroy();
      }
      for (let i = 0; !tables || i < tables.parts.length; i++) {\n`,
    );
  },
};
for (const name of process.argv[2]!.split('+')) changes[name]!();
