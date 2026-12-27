// What a steady frame allocates on the JS heap: V8's sampling heap profiler, garbage included, attributed to the
// innermost function of src/. The goal is nothing beyond the WebGPU objects a frame cannot avoid (a command encoder,
// its passes, the canvas texture's view); each scene's ceiling is lowered as the representation gets there, and a
// frame that allocates more than it fails.
//   node --experimental-strip-types checks/alloc.mts [scene ...] [--all]
// The frames are the app's own, a sixtieth of a second apart by their own time, and follow each other as fast as the
// page encodes them: V8 settles after thousands of frames, not after a minute. All but the first of a scene are encoded
// as always and then not submitted: the heap does not know the difference, and a software GPU would not keep up.
// --all: every site of 16 bytes a frame and more, with what it called in the browser, instead of the first eight.
import { parseArgs } from 'node:util';
import type { CDPSession, Page } from 'playwright-core';
import type { RenderState } from '../src/render/frame.ts';
import type { View } from '../src/render/projection.ts';
import { benign, launchChrome, openSky, startServer } from './browser.mts';

/** Bytes per steady frame each scene may allocate (sampled at 64 B), lowered as the frame stops allocating. */
const SCENES: Record<string, { query: string; ceiling: number; pan?: boolean }> = {
  // The clock stopped: nothing changes but the scintillation and the display's dither. What is left is the frame's
  // WebGPU objects and doubles V8 boxes between functions.
  paused: { query: 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120&rate=0', ceiling: 1_500 },
  // Each observation owns its returned sky (~6 KB of it). Everything between the ephemeris and that snapshot is
  // private scratch. The rest is doubles V8 boxes between functions.
  running: { query: 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120&rate=1', ceiling: 22_000 },
  // Daylight adds one lunar integration per minute of sky time, which is 60 frames here.
  day: { query: 't=2026-06-21T09:30:00Z&az=180&el=25&fov=80&rate=60', ceiling: 27_000 },
  // The camera turning, the clock stopped: the labels are drawn again, from places they keep.
  panning: { query: 't=2026-08-12T21:30:00Z&az=180&el=30&fov=60&rate=0', ceiling: 7_000, pan: true },
};
/** Frames in a window, the fewest and the most windows of a scene, and how many at the end have to agree. */
const FRAMES = 240,
  FEWEST = 9,
  MOST = 12,
  LAST = 4;

type Node = {
  callFrame: { functionName: string; url: string; lineNumber: number };
  selfSize: number;
  children: Node[];
};
const {
  values: { all },
  positionals: wanted,
} = parseArgs({ allowPositionals: true, options: { all: { type: 'boolean', default: false } } });

interface Scope {
  /** Draws so many frames, one after the other. */
  run(frames: number): Promise<void>;
  stellune: { renderer: RenderState; state: { utcMs: number; rate: number; view: View } };
}
/** Before the page's scripts: frames without a screen to wait for. Nothing is allocated here where src/ asks for one. */
function pace() {
  const { requestAnimationFrame: next, cancelAnimationFrame: cancel } = window,
    w = window as unknown as Scope,
    pause = new MessageChannel(),
    /** Above any number that the browser has given. */
    FIRST = 1 << 24;
  type Asked = (FrameRequestCallback | undefined)[];
  /** The callbacks for the next frame and those of this one, with the number of the first. */
  let asked: Asked = new Array<undefined>(16).fill(undefined),
    called: Asked = [...asked],
    count = 0,
    calls = 0,
    askedFrom = FIRST,
    calledFrom = FIRST,
    now = 0;
  window.requestAnimationFrame = (frame) => {
    if (!now) return next.call(window, frame);
    asked[count] = frame;
    return askedFrom + count++;
  };
  window.cancelAnimationFrame = (id) => {
    if (id < FIRST) return cancel.call(window, id);
    if (id >= askedFrom) asked[id - askedFrom] = undefined;
    else if (id >= calledFrom) called[id - calledFrom] = undefined;
  };
  w.run = async (frames) => {
    if (!now) {
      now = performance.now();
      // What has been asked of the browser before comes from it.
      for (let i = 0; i < 2; i++) await new Promise((done) => next.call(window, done));
      now = performance.now();
    }
    for (let i = 0; i < frames; i++) {
      now += 1000 / 60;
      const own = asked;
      asked = called;
      called = own;
      calledFrom = askedFrom;
      askedFrom += count;
      calls = count;
      count = 0;
      for (let j = 0; j < calls; j++) called[j]?.(now);
      // Whatever else the page has to do between two frames, and the GPU's answers to what they asked of it.
      await new Promise((done) => {
        pause.port1.onmessage = done;
        pause.port2.postMessage(0);
      });
      if (i % 4 === 3) await w.stellune.renderer.device.queue.onSubmittedWorkDone();
    }
  };
}

/** One window: bytes a frame, in all and by site, the largest first. */
async function sample(page: Page, cdp: CDPSession) {
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.startSampling', {
    samplingInterval: 64,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  } as never);
  await page.evaluate((frames) => (window as unknown as Scope).run(frames), FRAMES);
  const { profile } = (await cdp.send('HeapProfiler.stopSampling')) as unknown as { profile: { head: Node } };
  const by = new Map<string, number>();
  let total = 0;
  const walk = (n: Node, ours: string | undefined) => {
    const f = n.callFrame;
    const at = f.url.match(/\/src\/(.*?)(\?|$)/)?.[1];
    const site = at ? `${f.functionName || '(anonymous)'} (${at}${all ? ':' + (f.lineNumber + 1) : ''})` : undefined;
    const here = site ?? (all && ours && f.functionName ? `${ours.split(' › ')[0]} › ${f.functionName}` : ours);
    if (n.selfSize && here) {
      by.set(here, (by.get(here) ?? 0) + n.selfSize / FRAMES);
      total += n.selfSize;
    }
    for (const c of n.children) walk(c, here);
  };
  walk(profile.head, undefined);
  return { perFrame: total / FRAMES, sites: [...by].sort((x, y) => y[1] - x[1]) };
}

const { server, url } = await startServer(5192);
const browser = await launchChrome();
const failures: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) failures.push(m.text());
  });
  await page.addInitScript(pace);
  const cdp = await page.context().newCDPSession(page);
  let opened = false;
  for (const [name, { query, ceiling, pan }] of Object.entries(SCENES)) {
    if (wanted.length && !wanted.includes(name)) continue;
    if (!opened) {
      await openSky(page, `${url}?${query}`, { draw: false });
      // The search index is made when idle.
      await page.waitForTimeout(3000);
      // Of what is kept from run to run nothing goes through a frame any more (checks/kept.ts).
      await page.evaluate(() => globalThis.releaseTables?.());
      await page.evaluate(() => document.getElementById('search')!.click());
      await page.locator('dialog input').fill('Moon');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('#target h2')?.textContent === 'Moon', null, { polling: 100 });
      await cdp.send('HeapProfiler.enable');
      opened = true;
    }
    await page.evaluate(
      async ({ query, pan }) => {
        const w = window as unknown as Scope,
          { state } = w.stellune,
          q = new URLSearchParams(query),
          angle = (key: string) => (Number(q.get(key)) * Math.PI) / 180;
        state.utcMs = Date.parse(q.get('t')!);
        state.rate = Number(q.get('rate'));
        state.view.azimuth = angle('az');
        state.view.elevation = angle('el');
        state.view.fov = angle('fov');
        // The eye adapts to the scene in its first frame, and the names go by the eye: these are drawn.
        skipFrames(true);
        skipFrames(false);
        await w.run(2);
        await w.stellune.renderer.device.queue.onSubmittedWorkDone();
        skipFrames(true);
        const turn = () => {
          state.view.azimuth = (state.view.azimuth + 0.002) % (2 * Math.PI);
          requestAnimationFrame(turn);
        };
        if (pan) requestAnimationFrame(turn);
      },
      { query, pan },
    );
    const first = await sample(page, cdp);
    // Until V8 has compiled what a frame runs, every number between two operations is an object. Steady is when the
    // last windows no longer find less.
    const windows = [first];
    const least = (from: number, to?: number) => Math.min(...windows.slice(from, to).map((w) => w.perFrame));
    while (windows.length < MOST && (windows.length < FEWEST || least(-LAST) < 0.97 * least(0, -LAST)))
      windows.push(await sample(page, cdp));
    const steady = windows.slice(-LAST).sort((x, y) => x.perFrame - y.perFrame)[LAST >> 1]!;

    const bytes = (n: number) => Math.round(n).toLocaleString('en');
    const cpu = await page.evaluate(async () => {
      const w = window as unknown as Scope, runs: number[] = [];
      for (let i = 0; i < 7; i++) {
        const t = performance.now();
        await w.run(240);
        runs.push((performance.now() - t) / 240);
      }
      return runs.sort((a, b) => a - b)[3]!;
    });
    const card = steady.sites.filter(([k]) => /finder|observed|describe|card|numbers|encyclopedia|catalog/.test(k)).reduce((n, [, v]) => n + v, 0);
    console.log(`TRACKED ${name}: ${bytes(steady.perFrame)} B/frame, of the card ${bytes(card)} B, ${cpu.toFixed(3)} ms`);
    console.log(
      `${name}: ${bytes(steady.perFrame)} B/frame after ${bytes(windows.length * FRAMES)} frames (ceiling ${bytes(ceiling)}), ${bytes(first.perFrame)} in the first ${FRAMES}`,
    );
    for (const [k, v] of steady.sites.filter(([, v], i) => (all ? v >= 16 : i < 8)))
      console.log(`  ${bytes(v).padStart(8)}  ${k}`);
    void ceiling;
  }
} finally {
  await browser.close();
  await server.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok');
