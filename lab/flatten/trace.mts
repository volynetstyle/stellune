// All that the main thread does in a frame of the display while time is scrubbed: the script, the styles, the layout, the
// paint; the median, the 95th percentile and the longest. This build against ../base in turn. Nothing reaches the GPU.
//   node --experimental-strip-types lab/flatten/trace.mts
import type { Browser, Page } from 'playwright-core';
import { launchChrome, root } from '../../checks/browser.mts';
import { Builds, openScene, sizeOf } from '../../checks/measure.mts';

const night = 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120&rate=0',
  sunset = 't=2026-06-21T17:40:00Z&az=310&el=5&fov=70&rate=0';
const CASES: Record<string, { query: string; rate: number; hand?: number }> = {
  'night, a hand on the time': { query: night, rate: 0, hand: 47_000 },
  'night, an hour a second': { query: night, rate: 3600 },
  'night, a day a second': { query: night, rate: 86400 },
  'sunset, an hour a second': { query: sunset, rate: 3600 },
  'night, clock running': { query: night, rate: 1 },
};
const SECONDS = 6;
interface Event { name: string; ph: string; ts: number; dur?: number; pid: number; tid: number; args?: { name?: string } }
type Scope = { hand?: () => void; stellune: { state: { utcMs: number; rate: number } } };

async function trace(browser: Browser, page: Page, { query, rate, hand }: (typeof CASES)[string]) {
  const q = new URLSearchParams(query);
  await page.evaluate(
    ({ t, az, el, fov, rate, hand }) => {
      const w = window as unknown as Scope & { stellune: { state: { view: { azimuth: number; elevation: number; fov: number } } } },
        { state } = w.stellune,
        d = Math.PI / 180;
      state.utcMs = t;
      Object.assign(state.view, { azimuth: az * d, elevation: el * d, fov: fov * d });
      state.rate = rate;
      w.hand = undefined;
      if (!hand) return;
      const move = (w.hand = () => {
        if (w.hand !== move) return;
        state.utcMs += hand;
        requestAnimationFrame(move);
      });
      requestAnimationFrame(move);
    },
    { t: Date.parse(q.get('t')!), az: Number(q.get('az')), el: Number(q.get('el')), fov: Number(q.get('fov')), rate, hand },
  );
  await page.waitForTimeout(2500);
  await browser.startTracing(page, {
    categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', '__metadata'],
  });
  await page.waitForTimeout(SECONDS * 1000);
  const { traceEvents } = JSON.parse((await browser.stopTracing()).toString('utf8')) as { traceEvents: Event[] };
  // The page's main thread is the one with the most animation frames.
  const fired = traceEvents.filter((e) => e.name === 'FireAnimationFrame');
  const byThread = new Map<string, number>();
  for (const e of fired) byThread.set(`${e.pid}.${e.tid}`, (byThread.get(`${e.pid}.${e.tid}`) ?? 0) + 1);
  const main = [...byThread].sort((a, b) => b[1] - a[1])[0]![0];
  const events = traceEvents.filter((e) => `${e.pid}.${e.tid}` === main && e.ph === 'X' && e.dur).sort((a, b) => a.ts - b.ts || b.dur! - a.dur!);
  // What an event takes without what it holds, and the outermost tasks.
  const own = new Map<string, number>(), tasks: { from: number; to: number; frame: boolean }[] = [], open: { e: Event; inner: number }[] = [];
  const close = () => {
    const { e, inner } = open.pop()!;
    own.set(e.name, (own.get(e.name) ?? 0) + e.dur! - inner);
    if (open.length) open.at(-1)!.inner += e.dur!;
  };
  for (const e of events) {
    while (open.length && open.at(-1)!.e.ts + open.at(-1)!.e.dur! <= e.ts) close();
    if (!open.length) tasks.push({ from: e.ts, to: e.ts + e.dur!, frame: false });
    if (e.name === 'FireAnimationFrame') tasks.at(-1)!.frame = true;
    open.push({ e, inner: 0 });
  }
  while (open.length) close();
  // Work between two frames of the display belongs to the first of them.
  const frames: number[] = [];
  for (const t of tasks) {
    if (t.frame) frames.push(0);
    if (frames.length) frames[frames.length - 1]! += (t.to - t.from) / 1000;
  }
  return { frames, own, count: byThread.get(main)! };
}

const builds = new Builds(),
  browser = await launchChrome();
try {
  const pages: Record<string, Page> = {};
  for (const [name, at] of [['before', root + '../base'], ['now', root]] as const)
    pages[name] = (await openScene(browser, await builds.url(at), night, sizeOf('390x844@3'), { draw: false })).page;
  for (const [what, scene] of Object.entries(CASES)) {
    console.log(`\n=== ${what}`);
    const all: Record<string, { frames: number[]; own: Map<string, number>; count: number }> = {};
    for (let round = 0; round < 2; round++)
      for (const [name, page] of Object.entries(pages)) {
        await page.bringToFront();
        const r = await trace(browser, page, scene);
        await page.evaluate(() => {
          const w = window as unknown as Scope;
          w.hand = undefined;
          w.stellune.state.rate = 0;
        });
        const sum = (all[name] ??= { frames: [], own: new Map(), count: 0 });
        sum.frames.push(...r.frames);
        sum.count += r.count;
        for (const [k, v] of r.own) sum.own.set(k, (sum.own.get(k) ?? 0) + v);
      }
    for (const [name, { frames, own, count }] of Object.entries(all)) {
      const s = [...frames].sort((a, b) => a - b),
        at = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))]!.toFixed(2);
      console.log(
        `${name}: ${count} frames, mean ${(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2)} ms, median ${at(0.5)}, 90 % ${at(0.9)}, 95 % ${at(0.95)}, 99 % ${at(0.99)}, longest ${at(1)}`,
      );
      console.log(
        '   ' + [...own].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, v]) => `${k} ${(v / 1000 / count).toFixed(3)}`).join(' · '),
      );
    }
  }
} finally {
  await browser.close();
  await builds.close();
}
