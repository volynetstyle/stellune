import assert from 'node:assert/strict';
import { cpSync, rmSync } from 'node:fs';
import { preview } from 'vite';
import { launchChrome, root } from './browser.mts';
const site = root + '.tmp/old/';
rmSync(site, { recursive: true, force: true });
cpSync(root + 'dist/', site, { recursive: true });
await preview({ root, build: { outDir: site }, preview: { port: 5199, strictPort: true, host: '127.0.0.1' } });
const old = 'http://127.0.0.1:5199/stellune/';
const browser = await launchChrome();
const context = await browser.newContext();
await context.route('https://stellune.pages.dev/**', (route) => route.fulfill({ contentType: 'text/html', body: 'new' }));
const page = await context.newPage();
await page.goto(old + 'about/');
await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60000 });
console.log('installed', await page.evaluate(() => caches.keys()));
rmSync(site, { recursive: true, force: true });
cpSync(root + '.tmp/moved/', site, { recursive: true });
// The first navigation still shows the kept copy, whose worker is then found to be old.
await page.goto(old + 'objects/moon/?s=abc#x').catch((e) => console.log('goto', String(e).split('\n')[0]));
await page.waitForURL('https://stellune.pages.dev/objects/moon/?s=abc#x', { timeout: 60000 });
const fresh = await context.newPage();
await fresh.goto(old + 'sky/?s=xyz').catch(() => {});
await fresh.waitForURL('https://stellune.pages.dev/sky/?s=xyz', { timeout: 30000 });
for (const [from, to] of [['', 'sky/'], ['?s=abc', 'sky/?s=abc'], ['about/', 'about/']]) {
  const one = await context.newPage();
  await one.goto(old + from).catch(() => {});
  await one.waitForURL('https://stellune.pages.dev/' + to, { timeout: 30000 });
  console.log(from || '(front)', '->', one.url());
}
const left = await context.newPage();
await left.goto('http://127.0.0.1:5199/stellune/sw.js');
const state = await left.evaluate(async () => [await caches.keys(), (await navigator.serviceWorker.getRegistrations()).length]);
console.log('left', state);
assert.deepEqual(state, [[], 0]);
console.log('moved OK');
process.exit(0);
