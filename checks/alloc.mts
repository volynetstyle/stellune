// What a steady frame allocates on the JS heap: V8's sampling heap profiler, garbage included, attributed to the
// innermost function of src/. The goal is nothing beyond the WebGPU objects a frame cannot avoid (a command encoder,
// its passes, the canvas texture's view); each scene's ceiling is lowered as the representation gets there, and a
// frame that allocates more than it fails.
//   node --experimental-strip-types checks/alloc.mts [scene ...]
import { benign, launchChrome, startServer } from './browser.mts';

/** Bytes per frame each scene may allocate (sampled at 64 B), lowered as the steady frame stops allocating. */
const SCENES: Record<string, { query: string; ceiling: number; pan?: boolean }> = {
  // The clock stopped: nothing changes but the scintillation and the display's dither. What is left is the frame's
  // WebGPU objects (~1.1 KB) and doubles V8 boxes between functions.
  paused: { query: 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120&rate=0', ceiling: 3_500 },
  // The clock running at real time: the sky is observed again every frame (src/astro/sky.ts, which allocates: the
  // ephemeris, Earth orientation and apparent places return new vectors).
  running: { query: 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120&rate=1', ceiling: 72_000 },
  // Daylight with the clock running: the sky map follows the Sun; the Moon is integrated again every second of wall
  // time (a minute of sky time), and whether four or five of those fall in the window spreads it over 78–126 KB.
  day: { query: 't=2026-06-21T09:30:00Z&az=180&el=25&fov=80&rate=60', ceiling: 135_000 },
  // The camera turning, the clock stopped: the labels are drawn again, from places they keep.
  panning: { query: 't=2026-08-12T21:30:00Z&az=180&el=30&fov=60&rate=0', ceiling: 20_000, pan: true },
};
const SECONDS = 4;

type Node = { callFrame: { functionName: string; url: string }; selfSize: number; children: Node[] };
const wanted = process.argv.slice(2);
const { server, url } = await startServer(5192);
const browser = await launchChrome();
const failures: string[] = [];
try {
  for (const [name, { query, ceiling, pan }] of Object.entries(SCENES)) {
    if (wanted.length && !wanted.includes(name)) continue;
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on('console', (m) => { if (m.type() === 'error' && !benign(m.text())) failures.push(`${name}: ${m.text()}`); });
    await page.goto(`${url}?${query}`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
    if (pan) await page.evaluate(() => {
      const state = (window as unknown as { stellune: { state: { view: { azimuth: number } } } }).stellune.state;
      const turn = () => { state.view.azimuth = (state.view.azimuth + 0.002) % (2 * Math.PI); requestAnimationFrame(turn); };
      requestAnimationFrame(turn);
    });
    // Settle: the tiles of the view, the search index made when idle, the adaptation.
    await page.waitForTimeout(3000);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.startSampling', { samplingInterval: 64, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true } as never);
    const frames = await page.evaluate((ms) => new Promise<number>((resolve) => {
      let n = 0;
      const t0 = performance.now();
      const count = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(count); else resolve(n); };
      requestAnimationFrame(count);
    }), SECONDS * 1000);
    const { profile } = await cdp.send('HeapProfiler.stopSampling') as unknown as { profile: { head: Node } };
    await page.close();

    const by = new Map<string, number>();
    let total = 0;
    const walk = (n: Node, ours: string | undefined) => {
      const f = n.callFrame;
      const at = f.url.match(/\/src\/(.*?)(\?|$)/)?.[1];
      const here = at ? `${f.functionName || '(anonymous)'} (${at})` : ours;
      if (n.selfSize && here) {
        by.set(here, (by.get(here) ?? 0) + n.selfSize);
        total += n.selfSize;
      }
      for (const c of n.children) walk(c, here);
    };
    walk(profile.head, undefined);
    const perFrame = total / frames;
    console.log(`${name}: ${frames} frames, ${Math.round(perFrame).toLocaleString('en')} B/frame (ceiling ${ceiling.toLocaleString('en')})`);
    for (const [k, v] of [...by].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`  ${Math.round(v / frames).toLocaleString('en').padStart(8)}  ${k}`);
    if (perFrame > ceiling) failures.push(`${name}: ${Math.round(perFrame)} B/frame > ${ceiling}`);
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
