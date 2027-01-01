// Out of the planetarium by its brand: by a transition or at once, in both builds, with its graphics processor and without.
import { chromium } from 'playwright-core';
import { chromeOptions } from '../../checks/browser.mts';
import { serveDist } from '../../checks/dist-server.ts';
const sites = { old: await serveDist(5321, { dist: '.tmp/old/dist' }), now: await serveDist(5322) };
for (const gpu of [false, true]) for (const wait of [0, 4000]) for (const name of ['old', 'now'] as const) for (const turn of [1, 2]) {
  const browser = await chromium.launch(chromeOptions());
  const page = await browser.newPage();
  await page.addInitScript((gpu) => {
    if (!gpu) Object.defineProperty(navigator, 'gpu', { value: undefined });
    addEventListener('pageswap', (e: any) => console.debug('lab swap ' + !!e.viewTransition));
    addEventListener('pagereveal', (e: any) => { Object.assign(window, { entered: !!e.viewTransition }); e.viewTransition?.ready.then(() => console.debug('lab ready'), (x: any) => console.debug('lab refused ' + x)); });
  }, gpu);
  const said: string[] = [];
  page.on('console', (m) => m.text().startsWith('lab ') && said.push(m.text().slice(4)));
  await page.goto(sites[name].url + 'about/');
  await page.locator('a[href="/sky/"]').first().click();
  await page.waitForURL('**/sky/');
  await page.waitForFunction(() => 'entered' in window, undefined, { timeout: 60000 });
  const into = await page.evaluate(() => (window as any).entered);
  await page.waitForTimeout(wait);
  const from = Date.now();
  await page.locator('a.brand').click();
  await page.waitForURL(sites[name].url);
  await page.waitForFunction(() => 'entered' in window, undefined, { timeout: 60000 });
  console.log(`gpu ${gpu} wait ${wait} ${name} ${turn}: into ${into}, out ${await page.evaluate(() => (window as any).entered)}, ${Date.now() - from} ms; ${said.join(', ')}`);
  await browser.close();
}
for (const site of Object.values(sites)) await site.close();
