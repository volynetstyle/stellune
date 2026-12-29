import { mkdirSync } from 'node:fs';
import { launchChrome, openSky, root, startServer } from './browser.mts';
const out = root + 'checks/out/'; mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5197), browser = await launchChrome();
const size = process.argv[2]!;
const q = 't=2026-12-29T16:27:51Z&lat=50.45&lon=30.52&az=230&el=10&fov=60&rate=1';
try {
  const context = await browser.newContext({ desk: { viewport: { width: 1000, height: 600 }, deviceScaleFactor: 3 }, phone: { viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, flat: { viewport: { width: 800, height: 360 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } }[size]!);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('LAB pageerror', e.message));
  await openSky(page, `${url}?${q}`, { draw: false });
  type S = { stellune: { state: { rate: number; utcMs: number } } };
  const bar = page.locator('.timeline'), box = (await bar.boundingBox())!;
  console.log('LAB', size, 'bar', JSON.stringify(box), 'clock', JSON.stringify(await page.locator('#clock').boundingBox()));
  const shot = async (name: string) => {
    const seen = await page.evaluate(() => { const c = document.getElementById('clock')!; return [c.dataset.unit, c.hasAttribute('data-flows'), c.querySelector('.mark')!.textContent, (c.querySelector('svg') as SVGElement).style.getPropertyValue('--turned'), c.querySelector('.when')!.textContent]; });
    console.log('LAB', size, name, JSON.stringify(seen));
    await page.screenshot({ path: `${out}dial-${size}-${name}.png`, clip: { x: Math.max(0, box.x - 10), y: box.y - 20, width: Math.min(box.width + 20, 380), height: box.height + 30 } });
  };
  await page.screenshot({ path: `${out}dial-${size}-page.png` });
  await shot('seconds');
  for (const rate of [60, 600, 3600, 0]) {
    await page.evaluate((r) => void ((window as unknown as S).stellune.state.rate = r), rate);
    await page.waitForTimeout(1500);
    await shot('rate' + rate);
  }
  const t = (await page.locator('#tape').boundingBox())!, y = t.y + t.height / 2;
  await page.mouse.move(t.x + t.width * 0.8, y); await page.mouse.down();
  for (let i = 1; i <= 10; i++) { await page.mouse.move(t.x + t.width * 0.8 - 8 * i, y); await page.waitForTimeout(30); }
  await shot('drag');
  await page.waitForTimeout(700); await shot('held'); await page.mouse.up();
  await page.locator('#live').click(); await page.waitForTimeout(1200); await shot('now');
  // How it moves: the turn of the ring as it is drawn, in marks from where it was, over 1.2 s.
  for (const rate of [1, -1, 60, -60, 600, -600, 3600]) {
    await page.evaluate((r) => void ((window as unknown as S).stellune.state.rate = r), rate);
    await page.waitForTimeout(700);
    const way = await page.evaluate(() => new Promise<string[]>((done) => {
      const svg = document.querySelector('#clock svg')!, mark = parseFloat(getComputedStyle(svg).getPropertyValue('--mark')), from = performance.now(), seen: string[] = [];
      let first = NaN, last = '';
      const look = () => {
        const at = parseFloat(getComputedStyle(svg).rotate) / mark; first = Number.isNaN(first) ? at : first;
        const by = (at - first).toFixed(1);
        if (by !== last) seen.push(`${Math.round(performance.now() - from)}:${(last = by)}`);
        performance.now() - from < 1200 ? requestAnimationFrame(look) : done(seen);
      };
      look();
    }));
    console.log('LAB', size, 'moves at', rate, way.length, 'steps', way.filter((_, i) => way.length < 16 || i % Math.ceil(way.length / 14) === 0).join(' '));
  }
  await page.evaluate(() => void ((window as unknown as S).stellune.state.rate = 1)); await page.waitForTimeout(500);
  for (let i = 0; i < 6; i++) await page.locator('#clock').screenshot({ path: `${out}move-${size}-${i}.png` });
  // How evenly it ticks.
  const ticks = await page.evaluate(() => new Promise<number[]>((done) => { const at: number[] = []; new MutationObserver(() => { at.push(performance.now()); if (at.length > 9) done(at.slice(1).map((t, i) => Math.round(t - at[i]!))); }).observe(document.querySelector('#clock .mark')!, { childList: true, characterData: true, subtree: true }); }));
  console.log('LAB', size, 'between ticks, ms', ticks.join(' '));
} finally { await browser.close(); await server.close(); }
process.exit(0);
