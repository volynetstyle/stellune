// Pictures of the same skies: shots.mts <directory>
import { mkdirSync } from 'node:fs';
import { launchChrome, openSky, startServer } from './browser.mts';
const out = process.argv[2]!;
mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5277);
const browser = await launchChrome();
const page = await browser.newPage({ viewport: { width: 1200, height: 750 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => console.log('page error', e.message));
page.on('console', (m) => m.type() === 'error' && console.log(m.text().slice(0, 600)));
const C = 'rate=0&terrain=0&labels=0&h=0';
const south = `t=2026-07-14T23:20:00Z&lat=-24&lon=0&${C}`, north = `t=2026-08-12T22:30:00Z&lat=45&lon=0&${C}`;
const scenes: [string, string][] = [
  ['centre-100', `${south}&el=80&az=0&fov=100`],
  ['centre-40', `${south}&look=M8&fov=40`],
  ['centre-15', `${south}&look=M8&fov=15`],
  ['cygnus-60', `${north}&look=Deneb&fov=60`],
  ['cygnus-20', `${north}&look=Deneb&fov=20`],
  ['cygnus-8', `${north}&look=Deneb&fov=8`],
  ['eye-60', `${north}&look=Deneb&fov=60&eye=1`],
  ['b68-1', `t=2026-06-14T00:00:00Z&lat=-24&lon=0&${C}&look=B%2068&fov=1.2`],
];
await openSky(page, `${url}?${scenes[0]![1]}`);
await page.addStyleTag({ content: 'body *:not(#sky):not(:has(#sky)) { visibility: hidden !important }' });
for (const [name, q] of scenes) {
  await page.evaluate((q) => (window as never as { stellune: { show(q: string): Promise<void> } }).stellune.show(q), q);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(name);
}
await browser.close();
await server.close();
