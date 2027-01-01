import { expect, it } from 'vitest';
import { JOBS, jobsOf, scopeOf } from '../tools/ci/plan.mts';

it.each([
  ['build', ['README.md', 'spec/architecture.md', 'tests/vec.test.ts']],
  ['app', ['src/app/ui/panel.tsx']],
  [
    'app',
    [
      'src/pages/sky.astro',
      'src/content/learn/twilight.md',
      'src/layouts/Atlas.astro',
      'public/manifest.webmanifest',
      'checks/site.mts',
      'README.md',
    ],
  ],
  ['full', ['src/app/ui/panel.tsx', 'src/render/frame.ts']],
  ['full', ['src/physics/cells.ts']],
  // What every check goes through, what decides how they are run, and what nobody has thought of.
  ['full', ['src/app/runtime/debug.ts']],
  ['full', ['checks/browser.mts']],
  ['full', ['tests/helpers.ts']],
  ['full', ['.github/workflows/ci.yml']],
  ['full', ['pnpm-lock.yaml']],
  ['full', ['astro.config.ts']],
  ['full', ['src/new/thing.ts']],
  ['full', []],
])('%s: %j', (scope, files) => expect(scopeOf(files)).toBe(scope));

it('gives a change of the interface only the checks that drive it, under the names their tables are kept by', () => {
  const jobs = jobsOf('app'),
    checks = jobs.flatMap(({ run }) => run);
  for (const name of [
    'site',
    'motion chrome',
    'motion engines',
    'pwa offline',
    'pwa release',
    'mobile touch',
    'mobile engines',
    'panels',
    'place',
    'kept-air',
    'unseen',
  ])
    expect(
      checks.filter((check) => check.includes('check:' + name)),
      name,
    ).toHaveLength(1);
  for (const part of ['place', 'frame', 'tables']) expect(checks).toContain('pnpm check:faults ' + part);
  expect(checks.some((check) => /check:(hidden|landscape|transfer)/.test(check))).toBe(false);
  for (const { job } of jobs) expect(JOBS.map((all) => all.job)).toContain(job);
});

it('runs every check when it runs them all, and none when they have passed', () => {
  expect(jobsOf('full')).toEqual(JOBS);
  expect(new Set(JOBS.map(({ job }) => job)).size).toBe(JOBS.length);
  expect(jobsOf('kept')).toEqual([]);
  expect(jobsOf('build')).toEqual([]);
});
