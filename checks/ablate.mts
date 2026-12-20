// Builds and parts of a build against each other, in GPU time per pass: which part of a frame costs what, and what a
// change is worth before it is made. The first variant is the control. The order of the variants is reversed in every
// other round, and each run of a variant is a new page.
//   node --experimental-strip-types checks/ablate.mts [file] [--group regexp] [--only regexp] [--rounds 3] [--bursts 36] [--by pass,pass] [--picture]
// The file (by default ablations.mts, the parts of this build) exports `groups`. A variant may be another checkout:
// { root }, so that several builds are compared as well as several edits of one.
// --by: passes that are the same in all variants. Times are then given at the control's median time of those passes,
// which takes out the clock of the GPU.
// --picture: also whether each variant leaves every pixel of the scene, the points and the Moon as the control has it. A
// target in which the control differs from itself in another round says nothing: overlapping stars blend in any order.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchChrome, root } from './browser.mts';
import { Builds, gpuTimes, openScene, picture, sizeOf, type Edits, type GpuRun, type Motion } from './measure.mts';
import { COST_SCENES } from './scenes.mts';

export interface Variant {
  root?: string;
  edits?: Edits;
  query?: string;
}
/** Scenes are names of COST_SCENES. The first variant is the control. */
export interface Group {
  scenes: string[];
  sizes: string[];
  motion: Motion;
  variants: Record<string, Variant>;
}
const argument = (name: string, fallback: string) => {
  const i = process.argv.indexOf('--' + name);
  return i < 0 ? fallback : process.argv[i + 1]!;
};
const file = process.argv[2]?.startsWith('--') ? undefined : process.argv[2];
const { groups } = (await import(pathToFileURL(resolve(file ?? root + 'checks/ablations.mts')).href)) as {
  groups: Record<string, Group>;
};
const rounds = Number(argument('rounds', '3')),
  bursts = Number(argument('bursts', '36')),
  by = argument('by', '').split(',').filter(Boolean),
  compare = process.argv.includes('--picture');
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return (s[s.length >> 1]! + s[(s.length - 1) >> 1]!) / 2;
};
const builds = new Builds(),
  browser = await launchChrome(),
  report: object[] = [];
try {
  for (const [group, { scenes, sizes, motion, variants: all }] of Object.entries(groups))
    if (new RegExp(argument('group', '.')).test(group))
      for (const size of sizes)
        for (const scene of scenes) {
          const query = COST_SCENES[scene]!,
            variants = Object.entries(all).filter(
              ([name], i) => i === 0 || new RegExp(argument('only', '.')).test(name),
            );
          const runs = variants.map((): GpuRun[] => []),
            pictures = variants.map((): Record<string, string>[] => []);
          for (let round = 0; round < rounds; round++)
            for (let j = 0; j < variants.length; j++) {
              const i = round % 2 ? variants.length - 1 - j : j,
                [, v] = variants[i]!;
              const { page, errors, close } = await openScene(
                browser,
                await builds.url(v.root ?? root),
                `${query}&rate=0&labels=0${v.query ?? ''}`,
                sizeOf(size),
                { edits: v.edits },
              );
              runs[i]!.push(await gpuTimes(page, motion, bursts));
              if (compare) pictures[i]!.push(await picture(page));
              if (errors.length) throw Error(errors.join('\n'));
              await close();
            }
          const same = (r: GpuRun) => (by.length ? by.reduce((sum, p) => sum + (r.passes[p] ?? 0), 0) : 1),
            unit = median(runs[0]!.map(same));
          const passes = [...new Set(runs.flat().flatMap((r) => Object.keys(r.passes)))];
          const repeats = (i: number, t: string) => pictures[i]!.every((p) => p[t] === pictures[0]![0]![t]);
          const targets = compare ? Object.keys(pictures[0]![0]!) : [],
            known = targets.filter((t) => rounds > 1 && repeats(0, t));
          const table = variants.map(([name], i) => {
            const at = (value: (r: GpuRun) => number) => runs[i]!.map((r) => (value(r) * unit) / same(r));
            const differs = compare ? known.filter((t) => !repeats(i, t)) : undefined;
            return {
              name,
              differs,
              frame: at((r) => r.total),
              passes: Object.fromEntries(passes.map((p) => [p, at((r) => r.passes[p] ?? 0)])),
            };
          });
          report.push({ group, scene, size, motion, by, ...(compare ? { compared: known } : {}), table });
          console.log(
            `\n${group}: ${scene} ${size} ${motion}${compare ? `, pictures compared by ${known.join(', ') || 'nothing'}` : ''}`,
          );
          for (const t of table) {
            const changed = passes
              .map((p) => ({ p, d: median(t.passes[p]!) - median(table[0]!.passes[p]!) }))
              .filter(({ d }) => Math.abs(d) >= 0.03);
            console.log(
              `  ${t.name.padEnd(34)} frame ${median(t.frame).toFixed(2)} [${t.frame.map((x) => x.toFixed(2)).join(' ')}]  ` +
                (t === table[0]
                  ? passes.map((p) => `${p} ${median(t.passes[p]!).toFixed(2)}`).join(' · ')
                  : changed.map(({ p, d }) => `${p} ${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(2)}`).join(' · ')) +
                (t.differs && t !== table[0]
                  ? `  ${t.differs.length ? 'other ' + t.differs.join(', ') : 'same picture'}`
                  : ''),
            );
          }
        }
} finally {
  await browser.close();
  await builds.close();
}
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(`${root}checks/out/ablate-${argument('name', 'last')}.json`, JSON.stringify(report, null, 1));
