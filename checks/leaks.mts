// Whether the page holds more each time the same things are done and undone in it (memory.mts): the panels, the search,
// objects chosen, days gone through; then another place and back. Nodes, listeners and GPU memory follow from the code,
// and none may be left. The engine compiles more of what is used more, so its own part has no limit; the browser
// frees its objects when it likes, so theirs is wide: the nodes and the listeners are counted.
//   node --experimental-strip-types checks/leaks.mts [--mutate]
// --mutate leaves something behind on purpose in each way, which has to be found.
import { launchChrome, root } from './browser.mts';
import { Builds, countCalls, openScene } from './measure.mts';
import { growth, held, journey, JOURNEYS, session, SESSIONS, UNITS, type Held } from './memory.mts';

/** What one time may leave behind. */
const ALLOWED: Held = { heap: 512, engine: Infinity, browser: 32768, buffers: 0, nodes: 0, listeners: 0, gpu: 0 };
const mutate = process.argv.includes('--mutate');
const failures: string[] = [];
const builds = new Builds(),
  browser = await launchChrome();
try {
  const { page, errors, close } = await openScene(
    browser,
    await builds.url(root),
    't=2026-08-12T21:30:00Z&az=180&el=50&fov=100&rate=0',
    { width: 1280, height: 720, ratio: 1 },
    { init: [countCalls], draw: false },
  );
  const cdp = await page.context().newCDPSession(page);
  // The search index is made when idle.
  await page.waitForTimeout(3000);
  await page.evaluate(() => globalThis.releaseTables?.());
  const say = (h: Held) =>
    (Object.keys(UNITS) as (keyof Held)[]).map((k) => `${k} ${Math.round(h[k]).toLocaleString('en')}`).join(', ');
  console.log('held:', say(await held(page, cdp)));
  const beyond = (left: Held) => (Object.keys(ALLOWED) as (keyof Held)[]).filter((k) => left[k] > ALLOWED[k]);
  if (mutate) {
    // Each way of leaving something behind, in a page that is otherwise the app's own.
    const ways: Partial<Record<keyof Held, () => void>> = {
      heap: () => void ((window as unknown as { left: object[] }).left ??= []).push(new Array(1000).fill(0.5)),
      buffers: () => void ((window as unknown as { left: object[] }).left ??= []).push(new Uint8Array(65536)),
      nodes: () => void ((window as unknown as { left: object[] }).left ??= []).push(document.createElement('p')),
      listeners: () => document.addEventListener('nothing', () => {}),
      gpu: () =>
        void (
          window as unknown as { stellune: { renderer: { device: GPUDevice } } }
        ).stellune.renderer.device.createBuffer({ label: 'left behind', size: 1024, usage: GPUBufferUsage.COPY_DST }),
    };
    for (const [key, leave] of Object.entries(ways)) {
      const { left } = await growth(
        page,
        cdp,
        async (page, times) => {
          for (let i = 0; i < times; i++) await page.evaluate(leave);
        },
        { warm: 5, times: 20 },
        (left) => beyond(left).length > 0,
      );
      const found = beyond(left).includes(key as keyof Held);
      console.log(`${found ? 'found' : 'MISSED'} ${key} left behind: ${say(left)}`);
      if (!found) failures.push(key + ' left behind were not found');
    }
  } else
    for (const [name, act, times] of [
      ['a session with the panels', session, SESSIONS],
      ['a journey and back', journey, JOURNEYS],
    ] as const) {
      const { left, most } = await growth(page, cdp, act, times, (left) => beyond(left).length > 0);
      console.log(`left by ${name}: ${say(left)}`);
      for (const [kind, bytes] of most) console.log(`  ${bytes.toFixed(1)} B of ${kind}`);
      for (const key of beyond(left))
        failures.push(`${name} leaves ${key} ${left[key].toFixed(1)}, allowed ${ALLOWED[key]}`);
    }
  failures.push(...errors);
  await close();
} finally {
  await browser.close();
  await builds.close();
}
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('ok');
