// All that the main thread does in a frame of the display while time is scrubbed: the script, the styles, the layout, the
// paint; the median, the 95th percentile and the longest. This build against ../base in turn. Nothing reaches the GPU.
//   node --experimental-strip-types lab/flatten/trace.mts
import type { Browser, Page } from 'playwright-core';
import { launchChrome, root } from '../../checks/browser.mts';
import { Builds, openScene, sizeOf } from '../../checks/measure.mts';

const night = 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120&rate=0',
  sunset = 't=2026-06-21T17:40:00Z&az=310&el=5&fov=70&rate=0';
const CASES: Record<string, { query: string; rate: number; hand?: number }> = {
  'sunset, an hour a second': { query: sunset, rate: 3600 },
};
const SECONDS = 5;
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
  await page.waitForTimeout(700);
  await browser.startTracing(page, {
    categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'toplevel', 'blink.user_timing'],
  });
  await page.evaluate(() => performance.mark('this page'));
  await page.waitForTimeout(SECONDS * 1000);
  const { traceEvents } = JSON.parse((await browser.stopTracing()).toString('utf8')) as { traceEvents: Event[] };
  const mark = traceEvents.find((e) => e.name === 'this page')!,
    main = `${mark.pid}.${mark.tid}`;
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
  return { frames, own, count: frames.length };
}


/** What each leaves out, by CSS or in the page. */
const VARIANTS: Record<string, { css?: string; still?: string[] }> = {
  now: {},
  'the slider keeps its value': { still: ['slider'] },
  'the clock keeps its text': { still: ['text'] },
  'both': { still: ['slider', 'text'] },
  'the ring stands': { still: ['ring'] },
  'digits in boxes of their own': {
    css: '.hours, .minutes { display: inline-block; width: 2ch; height: 1.2em; overflow: clip; contain: strict; vertical-align: bottom }',
  },
  'no tape': { css: '#tape canvas { display: none }' },
  'no time bar': { css: '.timeline { display: none !important }' },
};
const builds = new Builds(),
  browser = await launchChrome();
try {
  const { page } = await openScene(browser, await builds.url(root), sunset, sizeOf('390x844@3'), { draw: false });
  await page.evaluate(() => {
    const w = window as unknown as { still: Set<string> };
    w.still = new Set();
    const day = document.querySelector<HTMLInputElement>('#day')!,
      { set, get } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
    Object.defineProperty(day, 'value', { get: get!, set(v) { if (!w.still.has('slider')) set!.call(this, v); } });
    const { setAttribute } = day;
    day.setAttribute = (k, v) => void (w.still.has('slider') || setAttribute.call(day, k, v));
    const { setProperty } = CSSStyleDeclaration.prototype,
      ring = document.querySelector<SVGElement>('.dial svg')!.style;
    ring.setProperty = (...a) => void (w.still.has('ring') || setProperty.apply(ring, a));
    // Whatever way the text of the clock is written.
    for (const [proto, key] of [[CharacterData.prototype, 'data'], [Node.prototype, 'textContent'], [Node.prototype, 'nodeValue']] as const) {
      const d = Object.getOwnPropertyDescriptor(proto, key)!;
      Object.defineProperty(proto, key, { ...d, set(this: Node, v) {
        if (w.still.has('text') && (this.nodeType === 3 ? this.parentElement : (this as Element))?.closest?.('#clock')) return;
        d.set!.call(this, v);
      } });
    }
  });
  const style = await page.addStyleTag({ content: '/**/' });
  const sum: Record<string, { frames: number[]; own: Map<string, number>; count: number }> = {};
  await trace(browser, page, CASES['sunset, an hour a second']!);
  for (let round = 0; round < 2; round++)
    for (const [name, v] of Object.entries(VARIANTS)) {
      await style.evaluate((e, css) => void (e.textContent = css), v.css ?? '');
      await page.evaluate((still) => void ((window as unknown as { still: Set<string> }).still = new Set(still)), v.still ?? []);
      const r = await trace(browser, page, CASES['sunset, an hour a second']!),
        of = (sum[name] ??= { frames: [], own: new Map(), count: 0 });
      of.frames.push(...r.frames);
      of.count += r.count;
      for (const [k, t] of r.own) of.own.set(k, (of.own.get(k) ?? 0) + t);
    }
  const parts = ['FunctionCall', 'Layout', 'UpdateLayoutTree', 'PrePaint', 'Paint', 'Layerize', 'Commit', 'ThreadControllerImpl::RunTask'];
  console.log(`${'variant'.padEnd(30)} mean median 95 % | ${parts.map((p) => p.replace('ThreadControllerImpl::', '')).join(' ')}`);
  for (const [name, { frames, own, count }] of Object.entries(sum)) {
    const s = [...frames].sort((a, b) => a - b);
    console.log(
      `${name.padEnd(30)} ${(s.reduce((a, b) => a + b, 0) / s.length).toFixed(2)} ${s[s.length >> 1]!.toFixed(2)} ${s[Math.floor(0.95 * s.length)]!.toFixed(2)} | ${parts.map((p) => ((own.get(p) ?? 0) / 1000 / count).toFixed(3)).join(' ')}  (${count})`,
    );
  }
} finally {
  await browser.close();
  await builds.close();
}
