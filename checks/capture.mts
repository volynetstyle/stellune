// Renders fixed scenes in Chrome with WebGPU and saves screenshots to checks/out. Fails on WebGPU or console errors.
//   node --experimental-strip-types checks/capture.mts [scene ...]
import { mkdirSync, writeFileSync } from 'node:fs';
import { benign, launchChrome, openSky, root, startServer } from './browser.mts';
import { SCENES } from './scenes.mts';

const out = `${root}checks/out`;
mkdirSync(out, { recursive: true });

/** Earthshine in a deeper dusk and beside a thinner crescent. Only looked at: the frames compared with master are SCENES. */
const EARTHSHINE = {
  'crescent-dusk': 't=2026-12-12T15:20:00Z&look=moon&fov=3&labels=0',
  'crescent-dusk-wide': 't=2026-12-12T15:20:00Z&look=moon&fov=30&labels=0',
  'crescent-thin': 't=2026-12-11T14:50:00Z&look=moon&fov=3&labels=0',
};
const wanted = process.argv.slice(2);
const scenes = Object.entries({ ...SCENES, ...EARTHSHINE }).filter(
  ([name]) => wanted.length === 0 || wanted.includes(name),
);
const { server, url } = await startServer(5181);
const browser = await launchChrome();
const failures: string[] = [];
const timings: Record<string, number> = {};
// One page for every scene: the landscape, the atmosphere lookups and the pipelines are made once (on a CPU device
// they take most of a page load); each scene is shown in it with stellune.show, as its URL would.
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
let errors: string[] = [];
page.on('console', (m) => {
  if ((m.type() === 'error' || m.type() === 'warning') && !benign(m.text())) errors.push(`${m.type()}: ${m.text()}`);
});
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
try {
  await openSky(page, `${url}?${scenes[0]![1]}&rate=0`);
  for (const [name, params] of scenes) {
    const started = Date.now();
    await page.evaluate(
      (q) => (window as unknown as { stellune: { show(q: string): Promise<void> } }).stellune.show(q),
      `${params}&rate=0`,
    );
    const error = await page.evaluate(() => document.body.dataset.error);
    if (error) errors.push(`app: ${error}`);
    await page.waitForTimeout(1500);
    timings[name] = Date.now() - started;
    await page.screenshot({ path: `${out}/${name}.png` });
    const readout = await page.evaluate(() => document.getElementById('readout')?.innerText.replace(/\n/g, ' | '));
    console.log(`${name}: ${readout ?? ''} (${(timings[name]! / 1000).toFixed(1)} s)`);
    const unique = [...new Set(errors.map((e) => e.split('\n').slice(0, 14).join('\n')))];
    if (unique.length) failures.push(`${name}:\n  ${unique.slice(0, 4).join('\n  ')}`);
    errors = [];
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(`${out}/timings.json`, JSON.stringify(timings, null, 1));
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(`ok: ${scenes.length} scenes → checks/out`);
