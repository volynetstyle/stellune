// The runs of perf.mts in one table: what has changed first, then everything. To checks/out/perf.md, perf.json and the
// summary of the CI job.
//   node --experimental-strip-types checks/perf-report.mts <folder of perf-*.json> [--history=file.jsonl]
// --history adds a line with what does not depend on the machine, and shows the last of them.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './browser.mts';
import { FLOOR, judgeAll, type Judged, type Measured } from './compare.ts';

interface Run {
  part: string;
  run: string;
  old: string;
  now: string;
  machine: string;
  measured: Measured[];
}
const folder = process.argv[2];
if (!folder) throw new Error('Pass the folder with the runs');
const runs = readdirSync(folder, { recursive: true, encoding: 'utf8' })
  .filter((file) => /(^|[\\/])perf-.*\.json$/.test(file))
  .sort()
  .map((file) => JSON.parse(readFileSync(join(folder, file), 'utf8')) as Run);
if (!runs.length) throw new Error('No runs in ' + folder);
const { old, now } = runs[0]!;
if (runs.some((r) => r.old !== old || r.now !== now)) throw new Error('The runs are of different builds');

const judged = judgeAll(runs.flatMap((r) => r.measured));
const number = (v: number, unit: string) =>
  unit === 'B'
    ? Math.abs(v) >= 1e6
      ? (v / 1e6).toFixed(2) + ' MB'
      : Math.abs(v) >= 1e4
        ? (v / 1e3).toFixed(1) + ' kB'
        : Math.round(v) + ' B'
    : `${Number(v.toPrecision(3))} ${unit}`.trim();
const percent = (v: number) =>
  !Number.isFinite(v) ? 'new' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${(100 * Math.abs(v)).toFixed(1)} %`;
const SAYS = { less: '🟢 less', more: '🔴 more', same: 'same', unclear: '🟡 the runs disagree' };
const table = (rows: readonly Judged[]) =>
  [
    '| what | old | new | change | the old build against itself | |',
    '|---|--:|--:|--:|--:|---|',
    ...rows.map(
      (r) =>
        `| ${r.name} | ${number(r.old, r.unit)} | ${number(r.now, r.unit)} | ${percent(r.change)} | ${r.noise ? '±' + percent(r.noise).replace('+', '') : '–'} | ${SAYS[r.verdict]} |`,
    ),
  ].join('\n');
const changed = judged.filter((r) => r.verdict === 'more' || r.verdict === 'less'),
  unclear = judged.filter((r) => r.verdict === 'unclear');
const groups = new Map<string, Judged[]>();
for (const r of judged) {
  const name = r.name.split(' · ')[0]!;
  groups.set(name, [...(groups.get(name) ?? []), r]);
}
const text = [
  `## ${old.slice(0, 7)} → ${now.slice(0, 7)}`,
  '',
  `${judged.length} quantities. A change of what is timed or sampled is called one when it is beyond ${100 * FLOOR} % and beyond what two pages of the old build differ by, in every run and the same way. Sizes, calls and GPU memory are compared exactly. Times are of a CI machine without a GPU: they compare the builds and are no device's.`,
  '',
  changed.length ? table(changed) : '**Nothing has changed.**',
  '',
  ...(unclear.length ? ['The runs disagree about these:', '', table(unclear), ''] : []),
  '<details><summary>Everything</summary>',
  '',
  ...[...groups].flatMap(([name, rows]) => {
    const shown = rows.length > 40 ? rows.filter((r) => r.verdict !== 'same') : rows,
      rest = rows.length - shown.length;
    return [
      `**${name}**`,
      '',
      ...(shown.length ? [table(shown), ''] : []),
      ...(rest ? [`${rest} quantities are the same (\`perf.json\` has them).`, ''] : []),
    ];
  }),
  '</details>',
  '',
];

// ---------------------------------------------------------------- over the commits
const history = process.argv.find((a) => a.startsWith('--history='))?.slice('--history='.length);
if (history) {
  const kept = judged.filter((r) => /^(garbage|held at rest|left by|shipped · (all scripts|styles))/.test(r.name));
  const line = {
    commit: now,
    date: new Date().toISOString().slice(0, 10),
    of: Object.fromEntries(kept.map((r) => [r.name, r.now])),
  };
  type Line = typeof line;
  const before = existsSync(history)
    ? readFileSync(history, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Line)
        .filter((l) => l.commit !== now)
    : [];
  const all = [...before, line].slice(-200);
  writeFileSync(history, all.map((l) => JSON.stringify(l) + '\n').join(''));
  const shown = all.slice(-8);
  text.push(
    '<details><summary>Over the last commits</summary>',
    '',
    `| what | ${shown.map((l) => `${l.commit.slice(0, 7)}<br>${l.date}`).join(' | ')} |`,
    `|---|${shown.map(() => '--:').join('|')}|`,
    ...kept.map(
      (r) => `| ${r.name} | ${shown.map((l) => (r.name in l.of ? number(l.of[r.name]!, r.unit) : '')).join(' | ')} |`,
    ),
    '',
    '</details>',
    '',
  );
}
text.push(
  `Machines: ${[...new Set(runs.map((r) => r.machine).filter((m) => m && m !== 'unknown'))].join('; ') || 'not named'}.`,
);

const out = root + 'checks/out/';
mkdirSync(out, { recursive: true });
writeFileSync(out + 'perf.md', text.join('\n') + '\n');
writeFileSync(out + 'perf.json', JSON.stringify({ old, now, judged, runs }, null, 1));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text.join('\n') + '\n');
console.log(text.join('\n'));
