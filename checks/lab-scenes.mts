import { mkdirSync } from 'node:fs';
import { preview } from 'vite';
import { launchChrome, root } from './browser.mts';
const server = await preview({ preview: { port: 5187, host: '127.0.0.1' } });
const url = server.resolvedUrls!.local[0]!, out = root + 'checks/out/';
mkdirSync(out, { recursive: true });
const browser = await launchChrome();
const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
for (const [from, row] of [['eclipses/', '2 August 2027'], ['constellations/', 'Orion'], ['constellations/', 'Crux'], ['stars/', 'Rigil Kentaurus'], ['calendar/2027/planets/', '18 October']] as const) {
  await page.goto(url + from);
  const href = await page.locator('tr', { has: page.locator('th', { hasText: new RegExp('^' + row + '$') }) }).last().locator('a.view').getAttribute('href');
  await page.goto(new URL(href!, url).href);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180000 });
  await page.waitForFunction(() => document.querySelector('#target h2')?.textContent, null, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(4000);
  console.log(row, href, '->', await page.evaluate(() => [document.body.dataset.error, document.querySelector('#target h2')?.textContent, document.querySelector('#target')?.textContent?.slice(0, 200)]));
  await page.screenshot({ path: `${out}scene-${row.replaceAll(' ', '-')}.jpg`, type: 'jpeg', quality: 70 });
}
process.exit(0);
