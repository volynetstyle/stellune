// What the main thread does in a frame while time runs: by function, alone and with what it calls, on a phone and on a
// monitor. Nothing is sent to the GPU. V8 has settled before anything counts.
//   node --experimental-strip-types lab/flatten/main.mts
import type { CDPSession, Page } from 'playwright-core';
import { launchChrome, root } from '../../checks/browser.mts';
import { Builds, openScene, pace, pacedScene, sizeOf, type Paced } from '../../checks/measure.mts';

const PHONE = '390x844@3',
  MONITOR = '1920x1080';
const sunset = 't=2026-06-21T17:40:00Z&az=310&el=5&fov=70',
  night = 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120';
interface Case {
  size: string;
  query: string;
  /** Milliseconds of the sky that a hand moves the time by in each frame. */
  hand?: number;
  pan?: boolean;
}
const CASES: Record<string, Case> = {
  'sunset, an hour a second': { size: PHONE, query: sunset + '&rate=3600' },
  'night, an hour a second': { size: PHONE, query: night + '&rate=3600' },
  'night, a hand on the time': { size: PHONE, query: night + '&rate=0', hand: 47_000 },
  'night, clock running': { size: PHONE, query: night + '&rate=1' },
  'night, turning': { size: PHONE, query: night + '&rate=0', pan: true },
  'night, an hour a second, monitor': { size: MONITOR, query: night + '&rate=3600' },
};
const FRAMES = 600;

interface Node {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
  children?: number[];
}
async function profile(page: Page, cdp: CDPSession) {
  await cdp.send('Profiler.start');
  await page.evaluate((n) => (window as unknown as Paced).run(n), FRAMES);
  const { profile } = (await cdp.send('Profiler.stop')) as unknown as {
    profile: { nodes: Node[]; samples: number[]; timeDeltas: number[] };
  };
  const nodes = new Map(profile.nodes.map((n) => [n.id, n])),
    own = new Map<number, number>();
  profile.samples.forEach((id, i) => own.set(id, (own.get(id) ?? 0) + profile.timeDeltas[i]! / 1000 / FRAMES));
  const name = ({ callFrame: f }: Node) => {
    const file = /\/src\/(.*?)(\?|$)/.exec(f.url)?.[1] ?? /node_modules\/(.*?)(\?|$)/.exec(f.url)?.[1];
    return `${f.functionName || '(anonymous)'} · ${file ? `${file}:${f.lineNumber + 1}` : f.url ? 'harness' : 'browser'}`;
  };
  const self = new Map<string, number>(),
    whole = new Map<string, number>();
  const walk = (id: number, above: Set<string>): number => {
    const n = nodes.get(id)!,
      key = name(n),
      first = !above.has(key);
    if (first) above.add(key);
    let sum = own.get(id) ?? 0;
    self.set(key, (self.get(key) ?? 0) + sum);
    for (const c of n.children ?? []) sum += walk(c, above);
    if (first) {
      above.delete(key);
      whole.set(key, (whole.get(key) ?? 0) + sum);
    }
    return sum;
  };
  walk(profile.nodes[0]!.id, new Set());
  return { self, whole };
}

const builds = new Builds(),
  browser = await launchChrome();
try {
  for (const size of new Set(Object.values(CASES).map((c) => c.size))) {
    const { page, errors } = await openScene(browser, await builds.url(root), night + '&rate=0', sizeOf(size), {
      init: [pace],
      draw: false,
    });
    const cdp = await page.context().newCDPSession(page);
    await page.waitForTimeout(3000);
    await page.evaluate(() => globalThis.releaseTables?.());
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
    for (const [name, what] of Object.entries(CASES).filter(([, c]) => c.size === size)) {
      await pacedScene(page, what.query, what.pan);
      await page.evaluate((by) => {
        const w = window as unknown as Paced & { hand?: () => void; stellune: { state: { utcMs: number } } };
        w.hand = undefined;
        if (!by) return;
        const hand = (w.hand = () => {
          if (w.hand !== hand) return;
          w.stellune.state.utcMs += by;
          requestAnimationFrame(hand);
        });
        requestAnimationFrame(hand);
      }, what.hand);
      await page.evaluate((n) => (window as unknown as Paced).run(n), 2 * FRAMES);
      const spent = await page.evaluate(async (n) => {
        const w = window as unknown as Paced;
        w.spent = 0;
        w.timed = true;
        await w.run(n);
        w.timed = false;
        return w.spent / n;
      }, FRAMES);
      const { self, whole } = await profile(page, cdp);
      console.log(`\n=== ${name} (${size}): ${spent.toFixed(3)} ms a frame`);
      const top = (of: Map<string, number>, n: number) =>
        [...of]
          .filter(([k]) => !/^\((idle|root|program)\)/.test(k) && !k.endsWith('harness'))
          .sort((a, b) => b[1] - a[1])
          .slice(0, n)
          .map(([k, v]) => `  ${v.toFixed(3)}  ${k}`)
          .join('\n');
      console.log(`-- alone\n${top(self, 40)}\n-- with what it calls\n${top(whole, 60)}`);
    }
    if (errors.length) throw Error(errors.join('\n'));
    await page.context().close();
  }
} finally {
  await browser.close();
  await builds.close();
}
