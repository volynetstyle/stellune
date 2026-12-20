// What a steady frame allocates on the JS heap: V8's sampling heap profiler, garbage included, attributed to the
// innermost function of src/. The goal is nothing beyond the WebGPU objects a frame cannot avoid (a command encoder,
// its passes, the canvas texture's view); each scene's ceiling is lowered as the representation gets there, and a
// frame that allocates more than it fails.
//   node --experimental-strip-types checks/alloc.mts [scene ...] [--all]
// On SwiftShader (CI) a frame takes the processor long enough that V8 never settles. The frames are encoded there as
// always and then dropped instead of submitted: the heap does not know the difference.
// --all: every site of 16 bytes a frame and more, with what it called in the browser, instead of the first eight.
import { parseArgs } from 'node:util';
import type { CDPSession, Page } from 'playwright-core';
import { benign, launchChrome, startServer } from './browser.mts';

/** Bytes per steady frame each scene may allocate (sampled at 64 B), lowered as the frame stops allocating. */
const SCENES: Record<string, { query: string; ceiling: number; pan?: boolean }> = {
  // The clock stopped: nothing changes but the scintillation and the display's dither. What is left is the frame's
  // WebGPU objects and doubles V8 boxes between functions.
  paused: { query: 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120&rate=0', ceiling: 1_500 },
  // Each observation owns its returned sky (~6 KB of it). Everything between the ephemeris and that snapshot is
  // private scratch. The rest is doubles V8 boxes between functions.
  running: { query: 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120&rate=1', ceiling: 22_000 },
  // Daylight adds one lunar integration per second of wall time. Leave room for slower GPUs that spread
  // the cost over fewer frames.
  day: { query: 't=2026-06-21T09:30:00Z&az=180&el=25&fov=80&rate=60', ceiling: 27_000 },
  // The camera turning, the clock stopped: the labels are drawn again, from places they keep.
  panning: { query: 't=2026-08-12T21:30:00Z&az=180&el=30&fov=60&rate=0', ceiling: 7_000, pan: true },
};
/** Seconds in a window, the fewest and the most windows of a scene, and how many at the end have to agree. */
const SECONDS = 4,
  FEWEST = 15,
  MOST = 25,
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

/** One window: bytes a frame, in all and by site, the largest first. */
async function sample(page: Page, cdp: CDPSession) {
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.startSampling', {
    samplingInterval: 64,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  } as never);
  const frames = await page.evaluate(
    (ms) =>
      new Promise<number>((resolve) => {
        let n = 0;
        const t0 = performance.now();
        const count = () => {
          n++;
          if (performance.now() - t0 < ms) requestAnimationFrame(count);
          else resolve(n);
        };
        requestAnimationFrame(count);
      }),
    SECONDS * 1000,
  );
  const { profile } = (await cdp.send('HeapProfiler.stopSampling')) as unknown as { profile: { head: Node } };
  const by = new Map<string, number>();
  let total = 0;
  const walk = (n: Node, ours: string | undefined) => {
    const f = n.callFrame;
    const at = f.url.match(/\/src\/(.*?)(\?|$)/)?.[1];
    const site = at ? `${f.functionName || '(anonymous)'} (${at}${all ? ':' + (f.lineNumber + 1) : ''})` : undefined;
    const here = site ?? (all && ours && f.functionName ? `${ours.split(' › ')[0]} › ${f.functionName}` : ours);
    if (n.selfSize && here) {
      by.set(here, (by.get(here) ?? 0) + n.selfSize / frames);
      total += n.selfSize;
    }
    for (const c of n.children) walk(c, here);
  };
  walk(profile.head, undefined);
  return { frames, perFrame: total / frames, sites: [...by].sort((x, y) => y[1] - x[1]) };
}

const { server, url } = await startServer(5192);
const browser = await launchChrome();
const failures: string[] = [];
try {
  for (const [name, { query, ceiling, pan }] of Object.entries(SCENES)) {
    if (wanted.length && !wanted.includes(name)) continue;
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('console', (m) => {
      if (m.type() === 'error' && !benign(m.text())) failures.push(`${name}: ${m.text()}`);
    });
    if (process.env.STELLUNE_GPU === 'swiftshader')
      await page.addInitScript(() => {
        const { finish } = GPUCommandEncoder.prototype,
          { submit } = GPUQueue.prototype,
          frames = new WeakSet<GPUCommandBuffer>();
        GPUCommandEncoder.prototype.finish = function (descriptor) {
          const commands = finish.call(this, descriptor);
          if (this.label === 'frame') frames.add(commands);
          return commands;
        };
        GPUQueue.prototype.submit = function (commands) {
          const [first] = commands;
          if ((window as unknown as { drop?: boolean }).drop && first && frames.has(first)) return undefined;
          return submit.call(this, commands);
        };
      });
    await page.goto(`${url}?${query}`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
      timeout: 180_000,
    });
    if (pan)
      await page.evaluate(() => {
        const state = (window as unknown as { stellune: { state: { view: { azimuth: number } } } }).stellune.state;
        const turn = () => {
          state.view.azimuth = (state.view.azimuth + 0.002) % (2 * Math.PI);
          requestAnimationFrame(turn);
        };
        requestAnimationFrame(turn);
      });
    // The tiles of the view, the search index made when idle, the adaptation.
    await page.waitForTimeout(3000);
    await page.evaluate(() => ((window as unknown as { drop?: boolean }).drop = true));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    const first = await sample(page, cdp);
    // Until V8 has compiled what a frame runs, every number between two operations is an object. Steady is when the
    // last windows no longer find less.
    const windows = [first];
    const least = (from: number, to?: number) => Math.min(...windows.slice(from, to).map((w) => w.perFrame));
    while (windows.length < MOST && (windows.length < FEWEST || least(-LAST) < 0.97 * least(0, -LAST)))
      windows.push(await sample(page, cdp));
    const steady = windows.slice(-LAST).sort((x, y) => x.perFrame - y.perFrame)[LAST >> 1]!;
    await page.close();

    const bytes = (n: number) => Math.round(n).toLocaleString('en');
    console.log(
      `${name}: ${bytes(steady.perFrame)} B/frame after ${windows.length * SECONDS} s (ceiling ${bytes(ceiling)}), ${bytes(first.perFrame)} in the first ${SECONDS}; ${steady.frames} frames`,
    );
    for (const [k, v] of steady.sites.filter(([, v], i) => (all ? v >= 16 : i < 8)))
      console.log(`  ${bytes(v).padStart(8)}  ${k}`);
    if (steady.perFrame > ceiling) failures.push(`${name}: ${bytes(steady.perFrame)} B/frame > ${ceiling}`);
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
