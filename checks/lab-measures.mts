import assert from 'node:assert/strict';
import { launchChrome } from './browser.mts';
const site = 'https://stellune.pages.dev/';
const browser = await launchChrome({ kept: false });
const sent: Record<string, unknown>[] = [], beacons: string[] = [], errors: string[] = [];
async function visit(prepare?: () => void) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 640, height: 400 } });
  await context.addInitScript(() => {
    Math.random = () => 0;
    const w = window as any, ask = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (d) { return (w.gpu = await ask.call(this, d)); };
    w.hide = (yes: boolean) => {
      Object.defineProperty(document, 'hidden', { value: yes, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
  if (prepare) await context.addInitScript(prepare);
  await context.route('https://static.cloudflareinsights.com/**', (route) => { beacons.push(route.request().frame().url()); return route.fulfill({ contentType: 'text/javascript', body: '' }); });
  await context.route(site + '**', async (route) => {
    const request = route.request(), path = request.url().slice(site.length);
    if (path === 't') {
      const body = request.postData()!;
      const answer = await fetch('http://localhost:8788/t', { method: 'POST', body, headers: { Origin: 'http://localhost:8788' } });
      sent.push({ status: answer.status, ...JSON.parse(body) });
      return route.fulfill({ status: 204 });
    }
    const r = await fetch('http://localhost:8788/' + path, { redirect: 'manual' });
    await route.fulfill({ status: r.status, headers: { 'content-type': r.headers.get('content-type') ?? '' }, body: Buffer.from(await r.arrayBuffer()) });
  });
  const page = await context.newPage();
  page.on('console', (m) => m.type() === 'error' && console.log('console:', m.text().slice(0, 300)));
  page.on('pageerror', (e) => errors.push(e.message));
  return page;
}
const ready = (page: any) => page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180000 });
const scene = 'sky/?t=2026-08-12T21:30:00Z&lat=50.45&lon=30.52&az=180&el=35&fov=100&rate=3600';

let page = await visit();
await page.goto(site + 'about/');
await page.waitForTimeout(1500);
assert.deepEqual(beacons, [site + 'about/']);
assert.deepEqual(JSON.parse((await page.getAttribute('script[data-cf-beacon]', 'data-cf-beacon'))!), { token: process.env.STELLUNE_BEACON, spa: false });
await page.goto(site + scene);
await ready(page);
await page.waitForTimeout(5000);
await page.evaluate(() => (window as any).hide(true));
await page.evaluate(() => (window as any).hide(false));
await page.evaluate(() => (window as any).hide(true));
await page.waitForTimeout(500);
console.log(JSON.stringify(sent, null, 1));
assert.equal(beacons.length, 1, 'a scene was told to Web Analytics');
assert.equal(sent.length, 1);
assert.equal(sent[0]!.status, 204);
assert.equal(sent[0]!.outcome, 'ready');
await page.evaluate(() => (window as any).hide(false));
await page.evaluate(() => (window as any).gpu.destroy());
await page.waitForTimeout(3000);
console.log('loss', JSON.stringify(sent.slice(1)));
assert.equal(sent.filter((s) => s.kind === 'loss').length, 1);
assert.doesNotMatch(JSON.stringify(sent), /50\.45|30\.52|2026-08|grandbarachois/);
await page.context().close();

const before = sent.length;
page = await visit(() => localStorage.setItem('stellune-unmeasured', '1'));
await page.goto(site + 'sky/');
await ready(page);
await page.evaluate(() => (window as any).hide(true));
await page.waitForTimeout(500);
assert.equal(sent.length, before, 'refused, and yet sent');
assert.equal(await page.locator('#measured').isChecked(), false);
await page.context().close();
console.log('errors', errors);
console.log('measured OK');
await browser.close();
