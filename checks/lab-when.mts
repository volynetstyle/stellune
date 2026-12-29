import { launchChrome, openSky, startServer } from './browser.mts';
const { server, url } = await startServer(5197), browser = await launchChrome();
type S = { stellune: { renderer: { backdrop: { version: number }; render(...a: unknown[]): void } }; seen: string[]; n: number };
try {
  for (const labels of [1, 0]) for (const el of [40, 80]) {
    const page = await browser.newPage({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.addInitScript(() => { const w = window as unknown as S; w.seen = []; w.n = 0; });
    await openSky(page, `${url}?t=2026-06-21T12:00:00Z&lat=45&lon=0&az=180&el=${el}&fov=70&rate=0&labels=${labels}`, { draw: true });
    const seen = await page.evaluate(() => new Promise<string>((done) => {
      const w = window as unknown as S, { renderer } = w.stellune, from = performance.now(), v0 = renderer.backdrop.version, bar = document.querySelector<HTMLElement>('.timeline')!, draw = renderer.render, log: string[] = [];
      let last = '?', v = -1;
      renderer.render = function (...a) { w.n++; draw.apply(renderer, a); };
      const look = () => {
        const g = bar.style.getPropertyValue('--glass'), t = Math.round(performance.now() - from);
        if (g !== last || renderer.backdrop.version !== v) log.push(`${t}ms f${w.n} v${renderer.backdrop.version} glass=${g || '-'} bg=${getComputedStyle(bar).backgroundColor}`);
        last = g; v = renderer.backdrop.version;
        if (t < 9000) requestAnimationFrame(look); else done(`${w.n} frames, ${renderer.backdrop.version - v0} readings in ${t} ms\nLAB   ${log.slice(0, 7).join('\nLAB   ')}`);
      };
      look();
    }));
    console.log('LAB labels', labels, 'el', el, seen);
    await page.close();
  }
} finally { await browser.close(); await server.close(); }
process.exit(0);
