import { mkdirSync } from 'node:fs';
import sharp from 'sharp';
import { launchChrome, openSky, root, startServer } from './browser.mts';
const out = root + 'checks/out/'; mkdirSync(out, { recursive: true });
const { server, url } = await startServer(5197), browser = await launchChrome();
const size = process.argv[2]!, desk = size === 'desk';
const context = await browser.newContext(desk ? { viewport: { width: 900, height: 500 }, deviceScaleFactor: 2 } : { viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const lum = (r: number, g: number, b: number) => 0.2126 * lin(r / 255) + 0.7152 * lin(g / 255) + 0.0722 * lin(b / 255);
const copper = lum(201, 143, 87);
const at = (t: string, more = '') => `t=2026-06-21T${t}Z&lat=45&lon=0&az=180&el=40&fov=70&rate=0${more}`;
const scenes: [string, string][] = [
  ['noon', at('12:00:00')], ['noon-nolabels', at('12:00:00', '&labels=0')], ['noon-ground', at('12:00:00').replace('el=40', 'el=5')],
  ['noon-sun', at('12:00:00').replace('el=40', 'el=80')], ['sunset', at('19:40:00').replace('az=180&el=40', 'az=300&el=20')],
  ['twilight', at('20:20:00').replace('az=180&el=40', 'az=310&el=20')], ['night', at('00:30:00')],
];
try {
  await Promise.all([0, 1].map(async (k) => {
    for (const [name, q] of scenes.filter((_, i) => i % 2 === k)) {
      const page = await context.newPage();
      page.on('pageerror', (e) => console.log('LAB pageerror', e.message));
      await openSky(page, `${url}?${q}`);
      await page.waitForTimeout(6000);
      const b = (await page.locator('.timeline').boundingBox())!;
      const clip = { x: Math.max(0, b.x - 8), y: Math.max(0, b.y - 30), width: Math.min(b.width + 16, desk ? 900 : 360), height: b.height + 40 };
      await page.screenshot({ path: `${out}${size}-${name}.png`, clip });
      const style = (css: string) => page.evaluate((css) => { let s = document.getElementById('lab'); if (!s) document.head.append((s = Object.assign(document.createElement('style'), { id: 'lab' }))); s.textContent = '*{transition:none!important}' + css; }, css);
      const ground = async (css: string) => {
        await style('.timeline>*{visibility:hidden!important}' + css);
        await page.waitForTimeout(400);
        const { data, info } = await sharp(await page.screenshot({ clip: { x: b.x + 20, y: b.y + 4, width: b.width - 40, height: b.height - 8 } })).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const all: number[] = [];
        for (let i = 0; i < data.length; i += info.channels) all.push(lum(data[i]!, data[i + 1]!, data[i + 2]!));
        all.sort((a, b) => a - b);
        const c = (l: number) => ((Math.max(copper, l) + 0.05) / (Math.min(copper, l) + 0.05)).toFixed(2);
        return `median ${c(all[all.length >> 1]!)} p95 ${c(all[Math.floor(all.length * 0.95)]!)} worst ${c(all.at(-1)!)}`;
      };
      const glass = await page.evaluate(() => document.querySelector<HTMLElement>('.timeline')!.style.getPropertyValue('--glass'));
      console.log('LAB', size, name, 'glass', glass || 'none', '| copper now:', await ground(''), '| before:', await ground('.timeline{--glass:0!important}'));
      await style('.timeline{--glass:0!important}'); await page.waitForTimeout(400);
      await page.screenshot({ path: `${out}${size}-${name}-before.png`, clip });
      if (name === 'noon' && desk) {
        await style(''); await page.locator('#clock').hover(); await page.waitForTimeout(500);
        await page.screenshot({ path: `${out}${size}-${name}-hover.png`, clip });
      }
      await page.close();
    }
  }));
} finally { await browser.close(); await server.close(); }
process.exit(0);
