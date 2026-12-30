// What a frame asks of the GPU, and what the app keeps there, held to spec/envelope.json: passes, workgroups, draws,
// objects made, writes and their bytes, and the memory, with that of a place that is being prepared. All of it follows
// from the code and the view, not from the speed of the machine, so it is equal on SwiftShader and CI can require it. A
// frame that asks for more fails. If that is wanted, the new number goes into the file and its reason into
// spec/regressions.md, in the same commit. Times are no part of it (pnpm bench:ab, on a real GPU).
//   node --experimental-strip-types checks/envelope.mts [--record] [--build=../base]
// --record writes the numbers of this build as the new limits. --build measures another checkout and holds it to nothing.
// Both also go to checks/out/envelope-<commit>.json.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { Place } from '../src/render/state.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Sky } from '../src/astro/sky.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import { launchChrome, root } from './browser.mts';
import { Builds, countCalls, openScene } from './measure.mts';
import { COST_SCENES } from './scenes.mts';

type Numbers = Record<string, number>;
/** By view and motion, or `memory` and `a place in preparation`: the quantity and its value. */
type Envelope = Record<string, Numbers>;
type Ledger = Record<'counts' | 'bytes', Numbers> & Record<'total' | 'peak', number>;

const file = root + 'spec/envelope.json';
const build = process.argv.find((a) => a.startsWith('--build='))?.slice('--build='.length);
const record = process.argv.includes('--record');
if (build && record) throw new Error('--record is for this build');
const SIZE = { width: 1280, height: 720, ratio: 1 };
/** Frames drawn before those that are counted, and those. Enough for what the sky map spreads over several. */
const WARM = 12,
  FRAMES = 12;

const measured: Envelope = {};
const builds = new Builds();
const browser = await launchChrome();
try {
  const url = await builds.url(build ?? root);
  for (const [name, query] of Object.entries(COST_SCENES)) {
    const { page, errors, close } = await openScene(browser, url, query + '&rate=0&labels=0', SIZE, {
      // What is counted is what the code asks for. The answers of the GPU change none of it. A frame is counted before
      // it is skipped.
      init: [...(process.env.STELLUNE_GPU === 'swiftshader' ? [() => skipFrames(true)] : []), countCalls],
      draw: false,
    });
    const seen = await page.evaluate(
      async ({ warm, frames }) => {
        const { stellune, ledger } = window as unknown as {
          stellune: {
            renderer: RenderState;
            readonly sky: Sky;
            state: { view: View; options: Options; place: Place };
          };
          ledger(): Ledger;
        };
        const { renderer: r, state, sky } = stellune,
          step = 2.37 * r.view.pixelAngle,
          own = r.render.bind(r);
        // The app draws nothing of its own meanwhile, and each run is one task: nothing else comes between its frames.
        r.render = () => {};
        const run = (motion: string) => {
          const draw = (n: number) => {
            for (let i = 0; i < n; i++)
              own(
                // Another object is another sky: its light is computed and written again.
                motion === 'new sky' ? { ...sky } : sky,
                motion === 'turning' ? { ...state.view, azimuth: state.view.azimuth + step * (i + 1) } : state.view,
                state.options,
                0,
                10,
              );
          };
          draw(warm);
          if (motion === 'new sky') r.invalidateSky();
          ledger();
          draw(frames);
          return ledger();
        };
        const motions: Record<string, Ledger> = {};
        for (const motion of ['still', 'turning', 'new sky']) {
          motions[motion] = run(motion);
          await r.device.queue.onSubmittedWorkDone();
        }
        const memory = ledger().total;
        const path = '/src/physics/place.ts';
        const { placePhysics } = (await import(path)) as typeof import('../src/physics/place.ts');
        const { site, eyeHeight, atmosphere } = state.place;
        const prepare = r.preparePlace as typeof r.preparePlace | undefined;
        // With its first skies, as in the app.
        globalThis.skiesAhead = true;
        const air = await prepare?.call(r, state.place, placePhysics(site, eyeHeight, atmosphere));
        globalThis.skiesAhead = false;
        // Builds before M11 wrote a new place over the old one, with a peak of its own.
        if (!air) r.setPlace(state.place, placePhysics(site, eyeHeight, atmosphere));
        const { peak, total } = ledger();
        air?.discard();
        return { motions, memory, peak: peak - memory, waiting: total - memory, left: ledger().total - memory };
      },
      { warm: WARM, frames: FRAMES },
    );
    if (errors.length) throw new Error([...new Set(errors)].join('\n'));
    for (const [motion, { counts, bytes }] of Object.entries(seen.motions)) {
      const sum = (of: Numbers, wanted: (key: string) => boolean) =>
        Object.entries(of).reduce((a, [k, v]) => a + (wanted(k) ? v : 0), 0) / FRAMES;
      const starts = (prefix: string) => sum(counts, (k) => k.startsWith(prefix));
      measured[`${name}, ${motion}`] = Object.fromEntries(
        Object.entries({
          'compute passes': starts('beginComputePass'),
          'render passes': starts('beginRenderPass'),
          workgroups: starts('groups '),
          draws: starts('draw'),
          'pipelines set': starts('setPipeline'),
          'bind groups set': starts('setBindGroup'),
          'objects made': starts('create'),
          'copies and readbacks': starts('copy') + starts('mapAsync'),
          submissions: starts('submit'),
          writes: starts('write'),
          'bytes written': sum(bytes, () => true),
        }).map(([k, v]) => [k, Number(v.toFixed(3))]),
      );
    }
    // What the app keeps, and apart from it what a change of place adds for a moment: its tables are made beside the old.
    measured[`${name}, memory`] = { 'bytes kept': seen.memory };
    measured[`${name}, a place in preparation`] = {
      'bytes more, at the peak': seen.peak,
      'bytes more, until it is taken': seen.waiting,
      'bytes left if it is not taken': seen.left,
    };
    console.log(name, (seen.memory / 2 ** 20).toFixed(1), 'MiB');
    await close();
  }
} finally {
  await browser.close();
  await builds.close();
}

const of = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: build ?? root, encoding: 'utf8' }).trim();
const written = JSON.stringify(measured, null, 2) + '\n';
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(`${root}checks/out/envelope-${of}.json`, written);
if (record) writeFileSync(file, written);
else if (!build) {
  const limits = JSON.parse(readFileSync(file, 'utf8')) as Envelope;
  const more: string[] = [],
    less: string[] = [];
  for (const where of new Set([...Object.keys(limits), ...Object.keys(measured)]))
    for (const what of new Set([...Object.keys(limits[where] ?? {}), ...Object.keys(measured[where] ?? {})])) {
      const limit = limits[where]?.[what],
        now = measured[where]?.[what];
      if (limit === now) continue;
      const line = `${where}: ${what} ${limit ?? 'without a limit'} → ${now ?? 'not measured'}`;
      (limit === undefined || now === undefined || now > limit ? more : less).push(line);
    }
  // What was won is lost again unnoticed while the old limit stands.
  if (less.length) console.log(`\nless than the limit, which can be lowered (--record):\n${less.join('\n')}`);
  if (more.length) {
    console.error(`\nmore than spec/envelope.json allows:\n${more.join('\n')}`);
    process.exit(1);
  }
  console.log('ok: no frame asks for more than before');
}
