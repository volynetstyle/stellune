// A tour of the atlas in the old build and in the new one, in turns: from the click to the moment that the change begins to
// move, the longest gap between frames while it moves, the long tasks, the requests. CPU 4 times slower, 1.3 MB/s, 40 ms.
import { chromium, type Page } from 'playwright-core';
import { chromeOptions } from '../../checks/browser.mts';
import { serveDist } from '../../checks/dist-server.ts';
const own = (path: string, _: unknown, response: any) => { response.setHeader('Cache-Control', path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=0, must-revalidate'); return false; };
const sites = { old: await serveDist(5311, { dist: '.tmp/old/dist', own }), now: await serveDist(5312, { own }) };
const tour = ['#navigation a[href="/objects/"]', '.grid a[href="/objects/saturn/"]', 'back', '.grid a[href="/objects/m31/"]', '#navigation a[href="/learn/"]', '#navigation a[href="/calendar/"]', 'a.brand'];
type Step = { start: number; frames: number; gap: number; long: number; requests: number; kb: number };
const all: Record<string, Step[][]> = { old: [], now: [] };
function watch() {
  const say = (kind: string, value = 0) => console.debug('lab ' + JSON.stringify([kind, performance.timeOrigin + performance.now(), value]));
  const follow = (t: any) => t.ready.then(() => {
    say('ready');
    let moving = true, before = performance.now(), gap = 0, frames = 0;
    const frame = (time: number) => { gap = Math.max(gap, time - before); before = time; frames++; if (moving) requestAnimationFrame(frame); };
    requestAnimationFrame((time) => { before = time; requestAnimationFrame(frame); });
    t.finished.then(() => { moving = false; say('gap', gap); say('frames', frames); say('done'); });
  }, () => say('skipped'));
  new PerformanceObserver((list) => { for (const e of list.getEntries()) say('long', e.duration); }).observe({ type: 'longtask', buffered: true });
  addEventListener('pagereveal', (e: any) => { if (e.viewTransition) follow(e.viewTransition); });
  const start = document.startViewTransition?.bind(document);
  if (start) document.startViewTransition = ((u: any) => { const t = start(u); follow(t); return t; }) as any;
}
async function round(name: keyof typeof sites) {
  const browser = await chromium.launch(chromeOptions());
  const page: Page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: 1.3e6, uploadThroughput: 1.3e6 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  let said: [string, number, number][] = [], requests = 0, bytes = 0;
  page.on('console', (m) => { if (m.text().startsWith('lab ')) said.push(JSON.parse(m.text().slice(4))); });
  const names = new Map<string, string>();
  cdp.on('Network.requestWillBeSent', (e) => names.set(e.requestId, e.request.url.replace(/^.*?\d\//, '') + ' ' + e.type + ' ' + e.initiator.type));
  const heard: string[] = [];
  cdp.on('Network.loadingFinished', (e) => heard.push(names.get(e.requestId) + ' ' + Math.round(e.encodedDataLength)));
  cdp.on('Network.loadingFinished', (e) => { requests++; bytes += e.encodedDataLength; });
  await page.addInitScript(watch);
  await page.goto(sites[name].url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const steps: Step[] = [];
  for (const where of tour) {
    said = []; requests = bytes = 0;
    const link = where === 'back' ? undefined : page.locator(where).first();
    if (link) { await link.scrollIntoViewIfNeeded(); await link.hover(); await page.waitForTimeout(120); }
    // From the event itself, by the clock of the page.
    if (link) {
      await link.evaluate((a) => a.addEventListener('click', () => console.debug('lab ' + JSON.stringify(['click', performance.timeOrigin + performance.now(), 0])), { once: true, capture: true }));
      await link.click({ noWaitAfter: true });
    } else await page.evaluate(() => { console.debug('lab ' + JSON.stringify(['click', performance.timeOrigin + performance.now(), 0])); history.back(); });
    for (let i = 0; i < 100 && !said.some(([k]) => k === 'done' || k === 'skipped'); i++) await page.waitForTimeout(50);
    await page.waitForTimeout(400);
    const at = (kind: string) => said.find(([k]) => k === kind);
    const click = at('click')?.[1] ?? NaN;
    steps.push({ start: (at('ready')?.[1] ?? NaN) - click, gap: at('gap')?.[2] ?? NaN, frames: at('frames')?.[2] ?? NaN,
      long: said.filter(([k, t]) => k === 'long' && t >= click).reduce((s, [, , v]) => s + v, 0), requests, kb: bytes / 1024 });
  }
  all[name]!.push(steps);
  if (all[name]!.length === 1) console.log(name, heard.join('\n  '));
  await browser.close();
}
for (let i = 0; i < 3; i++) for (const name of i % 2 ? (['now', 'old'] as const) : (['old', 'now'] as const)) await round(name);
const middle = (v: number[]) => { const s = v.filter((x) => !Number.isNaN(x)).sort((a, b) => a - b); return s.length ? s[s.length >> 1]! : NaN; };
console.log('median of 3 | ' + tour.join(' | '));
for (const key of ['start', 'gap', 'frames', 'long', 'requests', 'kb'] as const)
  for (const name of ['old', 'now'])
    console.log(`${key.padEnd(9)}${name} ${tour.map((_, i) => { const v = all[name]!.map((r) => r[i]![key]); return `${middle(v).toFixed(0)} (${Math.min(...v).toFixed(0)}–${Math.max(...v).toFixed(0)})`.padStart(18); }).join('')}`);
for (const site of Object.values(sites)) await site.close();
