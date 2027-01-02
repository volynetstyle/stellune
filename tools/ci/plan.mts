// What a run of CI has to check, by what has changed. The checks of a pull request are those that its files can fail; the
// comparison of the frames with where it left master goes with every change of code, whatever its files say.
//   build  words and unit tests: the build with its tests
//   app    the interface, the pages, the services: also what drives them in a browser
//   full   everything else, a path that is not known here among it; every week on master, and by hand
//   kept   a merge into master with the very files that passed in its pull request: only the frames for the branches to
//          come, and the site
//
//   node --experimental-strip-types tools/ci/plan.mts        writes the outputs of the job `plan` of ci.yml
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export type Scope = 'build' | 'app' | 'full' | 'kept';
export interface Job {
  /** Names the tables kept for it as well (ci.yml), so it stays when only some of its checks run. */
  readonly job: string;
  readonly on?: string;
  readonly run: readonly string[];
}

/**
 * WebGPU on the CPU (SwiftShader). Long checks are split by their parts or with --shard (checks/shard.ts).
 *   gpu           every shader compiles, every scene renders without errors (one page for all scenes); screenshots kept
 *   angular       the observed field's invariant: every disc edge at α = asin(R/d) from its centre, at every FOV
 *   landscape     each landscape as the GPU samples it (BC7 or ASTC, encoded at load) against its file
 *   hidden        nothing on screen depends on a tile of the sky map that is not made, out of view or behind the ground
 *   meter         the meter's kept sums of the scene and of the Moon are those of the pixels on screen
 *   site          the static pages, links and the planetarium's controls
 *   motion        the pages of the atlas change one into another in place, by layers alone, in any haste; other engines
 *   mobile        touch, pace and resolution on a phone, a lost GPU, a page ended in the background, other engines
 *   panels        the interface between its states: no jump, no dead end; names of stars that can be chosen and fill a view
 *   faults        late, unordered and failed answers: every frame is of one state, whole
 *   unseen        nobody sees how skies, tables and landscapes are made: the frames meanwhile, on three modelled devices
 *   arrivals      what comes late comes in softly, and a landscape made in portions is the one that is made at once
 *   place         the reader's own place and its real air: consent, rounding, height; the services are played
 *   station       the space station once it is asked for: its passes, its path, its light and the words for an estimate
 *   awake         what goes its own way over the sky wakes no more frames and writes no more names than the picture needs
 *   kept-air      the tables made of the light kept on the device are those computed, to the last bit
 *   relations     a whole turn, the eye, the screen and the skies seen before change no light (metamorphic tests)
 *   pwa           the installed app with the server stopped, its downloads and the change of release
 *   stars         flux of an isolated source across FOV and pixel offsets
 *   halo          a zoom keeps the seeing and the exposure of a disc, and the eye's meter against Float64
 *   white         the eye's white at every place of a magnified view against Float64, for the Moon, planets and a dusk
 *   cycle         mesopic colour through dusk, night, dawn and moonlight
 *   assets        the daytime sky is independent of texture residency
 *   numerics      shader functions, lens images and radiometry against double precision
 *   transfer      sky radiance against discrete ordinates
 *   sky-table     the sky map mixed from the skies kept of a place against the sky computed for its instant
 *   field         the surface kernel against a Float64 quadrature, with faults it must detect
 *   observer      planet images in the app against an observer that starts from the ephemeris
 *   planet-maps   the planets with a map of their surface against an observer that follows every ray
 *   starlight     every star's light is in the sky once at any zoom, against its sum over the files
 *   scale         one sky on two pixel grids
 *   mutations     faulty point shaders the scale check must detect
 *   detail        the scene without its 16 bands against the scene with them, and at the edge of the view
 *   envelope      calls, bytes written and memory of a frame against spec/envelope.json
 *   alloc         what a steady frame allocates on the JS heap against its ceiling; the frames are not submitted
 *   leaks         the panels and a journey, done and undone again and again, leave nothing behind; and leaks it must find
 *   resources     a steady frame makes no GPU objects, and a resize gives back what it took
 *   work          what each change recomputes, and that invisible detail costs nothing
 *   photometry    sunlight, twilight, night and moonlight against published measurements, and the Moon as it is shown
 * Google Chrome has no build for Linux on ARM, so `gpu` starts it on x86; the rest runs in Playwright's Chromium on ARM,
 * where SwiftShader draws two to four times faster. One check fills all cores of a runner: a job runs its checks one
 * after another, all of them even if one fails, and the jobs are of about one length. A run on GitHub has 20 jobs at
 * once, and build, render and compare are 20.
 */
export const JOBS: readonly Job[] = [
  {
    job: 'gpu',
    on: 'ubuntu-latest',
    run: ['pnpm check:gpu'],
  },
  {
    job: 'hidden 1, cycle',
    run: ['pnpm check:hidden --shard=1/2', 'pnpm check:cycle', 'pnpm check:arrivals portions'],
  },
  {
    job: 'hidden astc 1, leaks',
    run: [
      'pnpm check:hidden astc --shard=1/2',
      'pnpm check:leaks',
      'pnpm check:leaks --mutate',
      'pnpm check:planet-maps --shard=1/2',
    ],
  },
  {
    job: 'angular, faults place, meter, scale',
    run: ['pnpm check:angular', 'pnpm check:faults place', 'pnpm check:meter', 'pnpm check:scale'],
  },
  {
    job: 'site, detail 1',
    run: ['pnpm exec astro build && pnpm check:site && pnpm check:motion chrome', 'pnpm check:detail --shard=1/2'],
  },
  {
    job: 'pwa offline, transfer, assets',
    run: [
      'STELLUNE_BASE=/stellune/ pnpm exec astro build && STELLUNE_BASE=/stellune/ pnpm check:pwa offline',
      'pnpm check:transfer',
      'pnpm check:assets',
      'pnpm check:arrivals fade',
    ],
  },
  {
    job: 'pwa release, halo',
    run: [
      'STELLUNE_BASE=/stellune/ pnpm exec astro build && STELLUNE_BASE=/stellune/ pnpm check:pwa release',
      'pnpm check:halo',
    ],
  },
  {
    job: 'mobile, numerics',
    run: [
      'pnpm check:mobile touch time lost',
      'pnpm check:place',
      'pnpm check:station',
      'pnpm check:kept-air',
      'pnpm check:models',
      'pnpm check:lens',
      'pnpm check:radiometry',
    ],
  },
  {
    job: 'mobile engines, mutations, landscape astc 1',
    run: [
      'pnpm exec playwright-core install --with-deps webkit firefox && pnpm check:mobile engines',
      'pnpm exec astro build && pnpm check:motion engines',
      'pnpm check:mutations',
      'pnpm check:landscape astc --shard=1/2',
      'pnpm check:planet-maps --shard=2/2',
    ],
  },
  {
    job: 'faults frame',
    run: ['pnpm check:faults frame', 'pnpm check:panels'],
  },
  {
    job: 'faults tables',
    run: ['pnpm check:faults tables', 'pnpm check:awake'],
  },
  {
    job: 'relations, landscape astc 2',
    run: ['pnpm check:relations', 'pnpm check:sky-table', 'pnpm check:landscape astc --shard=2/2'],
  },
  {
    job: 'observer, stars, hidden astc 2',
    run: ['pnpm check:observer', 'pnpm check:stars', 'pnpm check:hidden astc --shard=2/2'],
  },
  {
    job: 'white, work, photometry',
    run: ['pnpm check:white', 'pnpm check:invalidation', 'pnpm check:work', 'pnpm check:photometry'],
  },
  {
    job: 'field, detail 2, unseen',
    run: ['pnpm check:field', 'pnpm check:detail --shard=2/2', 'pnpm check:unseen'],
  },
  {
    job: 'envelope, hidden 2',
    run: ['pnpm check:envelope', 'pnpm check:resources', 'pnpm check:hidden --shard=2/2'],
  },
  {
    job: 'alloc, landscape',
    run: ['pnpm check:alloc', 'pnpm check:landscape', 'pnpm check:starlight'],
  },
];

/** No check in a browser depends on them. */
const WORDS = /^(notes\/.*|tests\/[^/]+\.test\.tsx?|([^/]+|spec\/[^/]+)\.md|LICENSE)$/;
/** What is around the sky. Its harness, which every check goes through, is not among it. */
const APP =
  /^(src\/(app|site|pages|layouts|components|content|pwa|services|jsx)\/(?!runtime\/debug\.ts).*|src\/((shared|storage)\.ts|content\.config\.ts)|public\/((icons|atlas)\/.*|[^/]+\.(svg|webmanifest))|checks\/(site|pages|motion|pwa|mobile|panels|place|station|station-files|awake|kept-air|faults|unseen|leaks|alloc)\.mts)$/;
const APP_CHECKS = /check:(site|motion|pwa|mobile|panels|place|station|awake|kept-air|faults|unseen|leaks|alloc)\b/;

/** What a change of these files needs. */
export function scopeOf(files: readonly string[]): Scope {
  if (!files.length || !files.every((file) => WORDS.test(file) || APP.test(file))) return 'full';
  return files.some((file) => APP.test(file)) ? 'app' : 'build';
}

export function jobsOf(scope: Scope): Job[] {
  if (scope === 'full') return [...JOBS];
  if (scope !== 'app') return [];
  return JOBS.map((job) => ({ ...job, run: job.run.filter((check) => APP_CHECKS.test(check)) })).filter(
    ({ run }) => run.length > 0,
  );
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const tried = <T,>(ask: () => T) => {
  try {
    return ask();
  } catch {
    return undefined;
  }
};

/** Whether the commit merged into master has the files that master has now, and its pull request passed with them. */
function passed(repository: string) {
  const merged = tried(() => git('rev-parse', '--verify', '--quiet', 'HEAD^2'));
  if (!merged || git('rev-parse', 'HEAD^{tree}') !== git('rev-parse', `${merged}^{tree}`)) return false;
  const runs = `repos/${repository}/actions/workflows/ci.yml/runs?event=pull_request&status=success&head_sha=${merged}`;
  return Number(tried(() => execFileSync('gh', ['api', runs, '--jq', '.total_count'], { encoding: 'utf8' }))) > 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { GITHUB_EVENT_NAME: event, GITHUB_BASE_REF: into, GITHUB_REPOSITORY: repository = '' } = process.env;
  // A file that has moved counts at both of its places.
  const changed = () =>
    git('diff', '--name-only', '--no-renames', git('merge-base', `origin/${into}`, 'HEAD'), 'HEAD').split('\n');
  const scope =
    event === 'pull_request'
      ? scopeOf(changed().filter(Boolean))
      : event === 'push' && passed(repository)
        ? 'kept'
        : 'full';
  const render = jobsOf(scope).map(({ run, ...job }) => ({ ...job, run: run.join('\n') }));
  const outputs = [
    `scope=${scope}`,
    `build=${scope !== 'kept'}`,
    `compare=${scope !== 'build'}`,
    `render=${JSON.stringify(render)}`,
  ];
  console.log(outputs.join('\n'));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, outputs.join('\n') + '\n');
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `Scope: **${scope}**, ${render.length} jobs of checks\n`);
}
