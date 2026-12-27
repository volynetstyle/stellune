// What a second of the clock costs the panels: signals, DOM, styles and layout, with the settings closed and open.
import { launchChrome, openSky, startServer } from './browser.mts';

const { server, url } = await startServer(5197);
const browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await openSky(page, `${url}?t=2026-08-12T21:30:00Z&az=180&el=50&fov=120&rate=0`, { draw: false });
  await page.waitForTimeout(2000);
  await page.evaluate(() => holdFrames(true));
  for (const panel of ['closed', 'open']) {
    if (panel === 'open') await page.locator('#collapse').evaluate((b: HTMLElement) => b.click());
    await page.waitForTimeout(500);
    for (const [name, step] of [
      ['second', 1000],
      ['minute', 60000],
    ] as const) {
      const result = await page.evaluate(async (step) => {
        const path = '/src/app/state/settings.ts';
        const { jumpTime, state } = (await import(path)) as typeof import('../src/app/state/settings.ts');
        const batch = (steps: number) => {
          let signals = 0,
            layout = 0;
          for (let i = 0; i < steps; i++) {
            const t = performance.now();
            jumpTime(state.utcMs + step);
            const u = performance.now();
            void document.querySelector<HTMLElement>('#panel')!.offsetHeight;
            signals += u - t;
            layout += performance.now() - u;
          }
          return [(signals / steps) * 1000, (layout / steps) * 1000] as const;
        };
        batch(1500);
        const runs = Array.from({ length: 9 }, () => batch(500));
        const median = (i: 0 | 1) => runs.map((r) => r[i]).sort((a, b) => a - b)[4]!;
        return { signals: median(0), layout: median(1), nodes: document.querySelectorAll('#panel *').length };
      }, step);
      console.log(
        `${panel} ${name}: ${result.signals.toFixed(1)} µs signals and DOM, ${result.layout.toFixed(1)} µs style and layout, ${result.nodes} elements`,
      );
    }
  }
} finally {
  await browser.close();
  await server.close();
}
