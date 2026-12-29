import { launchChrome, openSky, startServer } from './browser.mts';
import { allocations, pace, pacedScene, type Paced } from './measure.mts';
const { server, url } = await startServer(5192), browser = await launchChrome();
const day = 't=2026-03-10T13:30:00Z&az=100&el=30&fov=60&rate=1';
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.addInitScript(pace);
  const cdp = await page.context().newCDPSession(page);
  await openSky(page, `${url}?${day}`, { draw: false });
  await page.waitForTimeout(3000);
  await page.evaluate(() => globalThis.releaseTables?.());
  await cdp.send('HeapProfiler.enable');
  for (const object of ['', 'Jupiter']) {
    await pacedScene(page, day);
    if (object)
      await page.evaluate(async (object) => {
        const { run } = window as unknown as Paced, $ = (s: string) => document.querySelector<HTMLElement>(s)!;
        const input = $('dialog input') as HTMLInputElement;
        $('#search').click(); input.value = object;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await run(4);
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        for (let i = 0; i < 1500 && ($('#target').hidden || !$('#target .verdict span').textContent!.trim()); i++) {
          await run(1); await new Promise((d) => setTimeout(d, 20));
        }
        console.log($('#target .verdict span').textContent);
      }, object);
    let last!: Awaited<ReturnType<typeof allocations>>;
    for (let i = 0; i < 12; i++) last = await allocations(page, cdp, 240, true);
    const by = new Map<string, number>();
    for (const [site, v] of last.sites) { const k = site.split(' › ')[0]!.replace(/:\d+\)$/, ')'); by.set(k, (by.get(k) ?? 0) + v); }
    console.log(`SITES ${object || 'no card'} TOTAL ${Math.round(last.perFrame)}`);
    for (const [k, v] of [...by].sort((a, b) => b[1] - a[1]).slice(0, 16)) console.log(`SITES ${object || 'no card'} ${Math.round(v)} ${k}`);
  }
} finally { await browser.close(); await server.close(); }
