import { mkdirSync, writeFileSync } from 'node:fs';
import { preview } from 'vite';
import { launchChrome, root } from './browser.mts';
const server = await preview({ preview: { port: 5186, host: '127.0.0.1' } });
const url = server.resolvedUrls!.local[0]!, out = root + 'checks/out/';
mkdirSync(out, { recursive: true });
const browser = await launchChrome();
for (const width of [1440, 390]) {
  const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 }, reducedMotion: 'reduce' });
  page.on('pageerror', (e) => console.log('ERROR', e.message));
  for (const path of ['', 'calendar/', 'calendar/2027/', 'calendar/2027/moon/', 'calendar/2027/planets/', 'eclipses/', 'stars/', 'constellations/', 'learn/', 'learn/bright-star/', 'objects/saturn/']) {
    await page.goto(url + path);
    await page.evaluate(() => document.fonts.ready);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    if (wide !== width) console.log('WIDE', path, wide, width);
    await page.screenshot({ path: `${out}${path.replaceAll('/', '-') || 'home'}${width}.jpg`, type: 'jpeg', quality: 60, clip: { x: 0, y: 0, width, height: width === 390 ? 2200 : 1800 }, fullPage: true });
    if (width === 1440 && path) writeFileSync(`${out}${path.replaceAll('/', '-')}.txt`, await page.locator('main').innerText());
  }
  await page.close();
}
process.exit(0);
