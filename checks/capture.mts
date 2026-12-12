// Renders fixed scenes in Chrome with WebGPU and saves screenshots to checks/out. Fails on WebGPU or console errors.
//   node --experimental-strip-types checks/capture.mts [scene ...]
import { mkdirSync, writeFileSync } from 'node:fs';
import { benign, launchChrome, root, startServer } from './browser.mts';

const out = `${root}checks/out`;
mkdirSync(out, { recursive: true });

export const SCENES: Record<string, string> = {
  noon: 't=2026-06-21T09:30:00Z&az=180&el=25&fov=80',
  sunset: 't=2026-06-21T18:20:00Z&az=310&el=3&fov=70',
  twilight: 't=2026-06-21T19:05:00Z&az=320&el=8&fov=90',
  moonless: 't=2026-08-12T21:30:00Z&az=180&el=35&fov=100',
  fullmoon: 't=2026-08-28T21:00:00Z&az=150&el=15&fov=70',
  crescent: 't=2026-12-12T14:50:00Z&look=moon&fov=3&labels=0',
  evening: 't=2026-12-12T14:50:00Z&look=moon&fov=30&labels=0',
  moonzoom: 't=2026-08-28T22:00:00Z&look=moon&fov=0.8&labels=0',
  quarter: 't=2026-08-20T19:30:00Z&look=moon&fov=1.2&labels=0',
  jupiter: 't=2026-06-21T19:20:00Z&look=jupiter&fov=0.3&labels=0',
  zenith: 't=2026-08-12T21:30:00Z&az=0&el=89&fov=150&terrain=0',
  ground: 't=2026-06-21T07:00:00Z&az=200&el=-25&fov=60&labels=0',
  range: 't=2026-06-21T05:30:00Z&look=sun&fov=40&labels=0',
};

const wanted = process.argv.slice(2);
const scenes = Object.entries(SCENES).filter(([name]) => wanted.length === 0 || wanted.includes(name));
const { server, url } = await startServer(5181);
const browser = await launchChrome();
const failures: string[] = [];
const timings: Record<string, number> = {};
// One page for every scene: the landscape, the atmosphere lookups and the pipelines are made once (on a CPU device
// they take most of a page load); each scene is shown in it with stellune.show, as its URL would.
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
let errors: string[] = [];
page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !benign(m.text())) errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
try {
  await page.goto(`${url}?${scenes[0]![1]}&rate=0`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 300_000 });
  for (const [name, params] of scenes) {
    const started = Date.now();
    await page.evaluate((q) => (window as unknown as { stellune: { show(q: string): Promise<void> } }).stellune.show(q), `${params}&rate=0`);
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
