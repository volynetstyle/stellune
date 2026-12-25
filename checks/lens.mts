import assert from 'node:assert/strict';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import { launchChrome, openSky, startServer } from './browser.mts';

const { server, url } = await startServer(5199);
const browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 540 }, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => console.error(e.message));
  const query =
    '?look=Einstein%20Cross&t=2026-09-01T00:00:00Z&lat=0&lon=0&h=0&rate=0&terrain=0&labels=0&fov=0.05&seeing=0&psf=0.12';
  await openSky(page, url + query);
  let resolved = 0;
  for (const [seeing, fov] of [
    [0, 0.05],
    [2, 0.05],
    [0, 0.5],
  ] as const) {
    const result = await page.evaluate(
      async ({ seeing, fov }) => {
        const { renderer: r, state } = (
          window as unknown as {
            stellune: {
              renderer: RenderState & Inspected;
              state: { options: import('../src/render/state.ts').Options; view: { fov: number } };
            };
          }
        ).stellune;
        state.options = { ...state.options, seeing };
        state.view.fov = (fov * Math.PI) / 180;
        holdFrames(false);
        for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
        // From one frame: the eye is still adapting, and the points have the exposure of the frame that drew them.
        holdFrames(true);
        const { width, height } = r.targets!;
        const [img, eye] = await Promise.all([
          r.readScene(width / 2 - 128, height / 2 - 128, 256, 256, 'points'),
          r.readAdaptation(),
        ]);
        holdFrames(false);
        const y = img.data.filter((_, i) => i % 4 === 1);
        const peak = y.reduce((a, b) => Math.max(a, b), 0);
        const peaks = [];
        for (let j = 100; j < 156; j++)
          for (let i = 100; i < 156; i++) {
            const k = j * 256 + i;
            // Break ties in raster order when the half-float peak spans two pixels.
            if (
              y[k]! > peak * 0.2 &&
              [-257, -256, -255, -1, 1, 255, 256, 257].every((d) => (d < 0 ? y[k]! > y[k + d]! : y[k]! >= y[k + d]!))
            )
              peaks.push([i - 127.5, j - 127.5, y[k]!]);
          }
        return {
          peak,
          peaks,
          flux: (y.reduce((s, v) => s + v, 0) * r.view.pixelAngle ** 2) / eye[0]!,
        };
      },
      { seeing, fov },
    );
    console.log(seeing, fov, result);
    assert.equal(result.peaks.length, seeing || fov > 0.05 ? 1 : 4);
    if (!seeing && fov === 0.05) {
      resolved = result.flux;
      const span = Math.max(
        ...result.peaks.flatMap(([x, y]) => result.peaks.map(([a, b]) => Math.hypot(x! - a!, y! - b!))),
      );
      assert.ok(Math.abs((span * 180) / 1080 - 1.83) < 0.24, 'angular span within pixel sampling');
    }
    if (!seeing) assert.ok(Math.abs(result.flux / resolved - 1) < 0.02, 'flux conserved across zoom');
    await page.screenshot({ path: 'checks/out/lens-' + seeing + '-' + fov + '.png' });
  }
} finally {
  await browser.close();
  await server.close();
}
