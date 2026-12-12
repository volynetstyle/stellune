// Exercise the built site and its boundary with the WebGPU application.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { preview } from 'vite';
import { routes } from '../src/site/pages.ts';
import { launchChrome, root } from './browser.mts';

for (const route of routes) {
  const html = readFileSync(`${root}dist/${route ? route + '/' : ''}index.html`, 'utf8');
  assert.ok(html.includes(`<link rel="canonical" href="https://stellune.app/${route ? route + '/' : ''}"`));
  assert.match(html, /<title>[^<]+<\/title>/);
  assert.match(html, /<meta property="og:image"/);
  assert.doesNotMatch(html, /<!--(content|metadata)-->/);
  if (['sky', 'explore'].includes(route)) assert.match(html, /<canvas id="sky"/);
  else {
    assert.match(html, /<h1>/);
    assert.doesNotMatch(html, /<canvas|\.seph|stars\.bin/);
  }
}

const server = await preview({ preview: { port: 5186, host: '127.0.0.1' } });
const url = server.resolvedUrls!.local[0]!;
const browser = await launchChrome();
const out = root + 'checks/out';
mkdirSync(out, { recursive: true });
try {
  for (const path of routes) {
    const response = await fetch(url + path + '?ref=test');
    assert.equal(response.status, 200);
    assert.equal(response.url, url + (path ? path + '/' : '') + '?ref=test');
    await response.body?.cancel();
  }
  const page = await browser.newPage();
  const errors: string[] = [];
  const requests: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', r => { if (r.status() >= 400) errors.push(r.url()); });
  page.on('request', r => requests.push(r.url()));

  await page.goto(url);
  for (const [width, height] of [[1440, 900], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await page.screenshot({ path: `${out}/home-${width}.png` });
  }
  await page.locator('.choices [data-object="saturn"]').click();
  assert.equal(await page.locator('.caption').getAttribute('href'), url + 'objects/saturn/');
  await page.locator('.caption').click();
  await page.waitForURL('**/objects/saturn/');
  await page.locator('#search').click();
  await page.locator('dialog input').fill('M31');
  await page.keyboard.press('Enter');
  await page.waitForURL('**/objects/m31/');
  await page.locator('#night').click();
  await page.reload();
  assert.equal(await page.locator('#night').getAttribute('aria-pressed'), 'true');
  await page.locator('#night').click();
  assert.ok(!requests.some(r => /\/data\/|\/textures\/|\/main-.*\.js/.test(r)));
  const offline = await browser.newPage({ javaScriptEnabled: false });
  await offline.goto(url + 'objects/moon/');
  assert.equal(await offline.locator('h1').innerText(), 'Moon');
  assert.ok(await offline.locator('article .primary').isVisible());
  await offline.close();
  console.log('Static HTML, navigation and client isolation OK', routes.length, 'routes');

  await page.goto(url + '?t=2026-08-28T22:00:00Z&look=moon&rate=0&terrain=0&land=field');
  await page.waitForURL('**/sky/?*');
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180000 });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  await page.locator('#collapse').click();
  assert.ok(await page.locator('#settings').isVisible());
  await page.keyboard.press('Escape');
  await page.locator('#next').click();
  await page.waitForFunction(() => document.querySelector('#clock')?.textContent?.startsWith('29 Aug 2026'));
  await page.locator('#day').fill('43200');
  await page.waitForFunction(() => document.querySelector('#clock')?.textContent?.includes('12:00'));
  await page.locator('#search').click();
  await page.locator('dialog input').fill('Sirius');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('#target h2')?.textContent === 'Sirius');
  await page.locator('#target button').click();
  await page.locator('#day').fill('79200');
  await page.waitForFunction(() => document.querySelector('#clock')?.textContent?.includes('22:00'));
  await page.locator('a.brand').click();
  await page.waitForURL(url);
  await page.locator('#menu').click();
  await page.locator('nav a[href="/explore/"]').click();
  await page.waitForURL('**/explore/');
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180000 });
  assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  assert.ok(await page.locator('.scenes[open]').isVisible());
  await page.locator('summary').click();
  await page.locator('#night').click();
  await page.screenshot({ path: out + '/sky-red.png' });
  assert.deepEqual(errors, []);
  console.log('Legacy scene URL, settings, clock, star search and red mode OK');
} finally {
  await browser.close();
  await server.close();
}
