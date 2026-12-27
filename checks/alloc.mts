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
import { benign, launchChrome, openSky, startServer } from './browser.mts';
import { allocations, pace, pacedScene } from './measure.mts';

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
  FEWEST = 15,
  MOST = 25,
  LAST = 4;

const {
  values: { all },
  positionals: wanted,
} = parseArgs({ allowPositionals: true, options: { all: { type: 'boolean', default: false } } });

const { server, url } = await startServer(5192);
const browser = await launchChrome();
const failures: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) failures.push(m.text());
  });
  await page.addInitScript(pace);
  const cdp = await page.context().newCDPSession(page),
    sample = () => allocations(page, cdp, FRAMES, all);
  let opened = false;
  for (const [name, { query, ceiling, pan }] of Object.entries(SCENES)) {
    if (wanted.length && !wanted.includes(name)) continue;
    if (!opened) {
      await openSky(page, `${url}?${query}`, { draw: false });
      // The search index is made when idle.
      await page.waitForTimeout(3000);
      // Of what is kept from run to run nothing goes through a frame any more (checks/kept.ts).
      await page.evaluate(() => globalThis.releaseTables?.());
      await cdp.send('HeapProfiler.enable');
      opened = true;
    }
    await pacedScene(page, query, pan);
    const first = await sample();
    // Until V8 has compiled what a frame runs, every number between two operations is an object. Steady is when the
    // last windows no longer find less.
    const windows = [first];
    const least = (from: number, to?: number) => Math.min(...windows.slice(from, to).map((w) => w.perFrame));
    while (windows.length < MOST && (windows.length < FEWEST || least(-LAST) < 0.97 * least(0, -LAST)))
      windows.push(await sample());
    const steady = windows.slice(-LAST).sort((x, y) => x.perFrame - y.perFrame)[LAST >> 1]!;

    const bytes = (n: number) => Math.round(n).toLocaleString('en');
    console.log(
      `${name}: ${bytes(steady.perFrame)} B/frame after ${bytes(windows.length * FRAMES)} frames (ceiling ${bytes(ceiling)}), ${bytes(first.perFrame)} in the first ${FRAMES}`,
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
