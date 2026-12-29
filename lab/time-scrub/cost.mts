// What a frame with a new sky costs in this build and in another, by its passes, on the software GPU of CI: how many times
// more or less, not how many milliseconds of a real one.
//
//   node --experimental-strip-types lab/time-scrub/cost.mts <checkout of the other> <scene of COST_SCENES> ...
import { launchChrome, root } from '../../checks/browser.mts';
import { Builds, openScene } from '../../checks/measure.mts';
import { COST_SCENES } from '../../checks/scenes.mts';
import type { Sky } from '../../src/astro/sky.ts';
import type { RenderState } from '../../src/render/frame.ts';
import type { Inspected } from '../../src/render/inspect.ts';
import type { View } from '../../src/render/projection.ts';
import type { Options } from '../../src/render/state.ts';

interface Scope {
  stellune: { renderer: RenderState & Inspected; readonly sky: Sky; state: { view: View; options: Options } };
}
const [other, ...scenes] = process.argv.slice(2) as [string, ...string[]];
const builds = new Builds(),
  browser = await launchChrome();
try {
  for (const scene of scenes)
    for (const [name, dir] of [
      ['before', other],
      ['now', root],
    ] as const) {
      const { page, close } = await openScene(
        browser,
        await builds.url(dir),
        COST_SCENES[scene]! + '&rate=0&labels=0',
        { width: 640, height: 360, ratio: 1 },
        { draw: false },
      );
      const told = await page.evaluate(async () => {
        const { renderer: r, sky, state } = (window as unknown as Scope).stellune,
          draw = r.render.bind(r);
        r.render = () => {};
        skipFrames(false);
        if (!r.enableTimer()) throw Error('No timestamp queries');
        const timer = r.timer!;
        /** The passes of a frame, ms: the medians of `count` frames. */
        const measure = async (count: number, before: () => void) => {
          const all: Record<string, number[]> = {};
          for (let n = 0; n < count; n++) {
            before();
            const row = timer.beginFrame(n);
            draw(sky, state.view, state.options, 0, 10 + n / 60, 1);
            await timer.drain();
            row.labels.forEach((label, i) => (all[label] ??= []).push(row.passes?.[i] ?? NaN));
          }
          return Object.fromEntries(
            Object.entries(all).map(([label, v]) => [label, v.sort((a, b) => a - b)[v.length >> 1]!]),
          );
        };
        const first = await measure(1, () => {
          r.skyMap.forget?.();
          r.invalidateSky();
        });
        await measure(3, () => r.invalidateSky());
        const relit = await measure(9, () => r.invalidateSky());
        return { first, relit };
      });
      for (const [what, passes] of Object.entries(told)) {
        const own = Object.entries(passes).filter(([label]) => /^(sky|spectral)/.test(label) && label !== 'sky transfer');
        console.log(
          `${scene}, ${name}, ${what}: the sky ${own.reduce((sum, [, ms]) => sum + ms, 0).toFixed(1)} ms;`,
          Object.entries(passes)
            .map(([label, ms]) => `${label} ${ms.toFixed(1)}`)
            .join(', '),
        );
      }
      await close();
    }
} finally {
  await browser.close();
  await builds.close();
}
