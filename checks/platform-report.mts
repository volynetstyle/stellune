// What the cells of spec/platforms.ts have shown together, against what is recorded there: a table to
// checks/out/platforms.md and to the summary of the CI job. Fails if a cell shows less than is recorded.
//   node --experimental-strip-types checks/platform-report.mts <folder of platform-*.json>
//   node --experimental-strip-types checks/platform-report.mts --matrix      the cells as the matrix of a CI job
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CELLS, PHONES, REFERENCE, UNTESTED } from '../spec/platforms.ts';
import { against, judge, nameOf, type Answer } from './platforms.ts';

const given = process.argv[2];
if (given === '--matrix') {
  console.log(JSON.stringify({ include: CELLS.map(({ cell, on, browser, get }) => ({ cell, on, browser, get })) }));
  process.exit();
}
if (!given) throw new Error('Pass the folder with the answers, or --matrix');
const answers = new Map(
  readdirSync(given, { recursive: true, encoding: 'utf8' })
    .filter((file) => /(^|[\\/])platform-[^\\/]*\.json$/.test(file))
    .map((file) => JSON.parse(readFileSync(join(given, file), 'utf8')) as Answer)
    .map((answer) => [answer.cell, answer]),
);

/** What the browser says of itself, without the parts that all of them repeat. */
const version = (agent = '') =>
  /(Edg|Firefox)\/[\d.]+/.exec(agent)?.[0] ?? /(HeadlessChrome|Chrome|Version)\/[\d.]+/.exec(agent)?.[0] ?? '';
const plain = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ').slice(0, 200);
// The phones only where they were asked.
const rows = [...CELLS, ...PHONES.filter((c) => answers.has(c.cell))].map((cell) => {
  const answer = answers.get(cell.cell),
    verdict = judge(cell, answer, answers.get(REFERENCE));
  return { cell, answer, verdict, now: against(cell, verdict) };
});
const worse = rows.filter((r) => r.now === 'worse'),
  better = rows.filter((r) => r.now === 'better'),
  works = rows.filter((r) => r.verdict.shown === 'works');
const SAYS = {
  works: '✅ works',
  refuses: '➖ says that it cannot',
  other: '❔ another adapter',
  broken: '❌ broken',
  absent: '⏳ no answer',
};
const lines = [
  '# Browsers and graphics processors',
  '',
  `${works.length} of ${rows.length} cells draw the sky of the reference (\`${REFERENCE}\`). ` +
    (worse.length
      ? `**Worse than recorded: ${worse.map((r) => r.cell.cell).join(', ')}.**`
      : 'None is worse than recorded.') +
    (better.length
      ? ` Better than recorded, so change spec/platforms.ts: ${better.map((r) => r.cell.cell).join(', ')}.`
      : ''),
  '',
  '| Cell | Browser | Graphics | Shown | Recorded | Adapter | From the reference, mean / max of 255 | |',
  '|---|---|---|---|---|---|---|---|',
  ...rows.map(({ cell, answer, verdict, now }) => {
    const first = answer?.seen[0],
      far = verdict.mean === undefined ? '' : `${verdict.mean.toFixed(2)} / ${verdict.max!.toFixed(1)}`,
      why = [verdict.why, cell.note].filter(Boolean).join('. ');
    return `| \`${cell.cell}\` | ${cell.title} ${version(first?.agent)} | ${cell.gpu} | ${SAYS[verdict.shown]} | ${
      now === 'as recorded' ? 'the same' : cell.state ? `${cell.state}: **${now}**` : 'nothing yet'
    } | ${plain(nameOf(first))} | ${far} | ${plain(why)} |`;
  }),
  '',
  ...(rows.length === CELLS.length
    ? ['The phones were not asked: `gh workflow run platforms.yml -f phones=true`.', '']
    : []),
  'Not tested, so nothing is known here:',
  '',
  ...UNTESTED.map(({ what, why }) => `- ${what}: ${why}`),
  '',
];
const out = fileURLToPath(new URL('out/', import.meta.url));
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'platforms.md'), lines.join('\n'));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
console.log(lines.join('\n'));
process.exit(worse.length ? 1 : 0);
