// The flux of a point source is conserved by the view (spec display.point.flux): Σ L·ΔΩ of its sprite in the points
// target is the same at every field of view and sub-pixel place, with the scintillation clock frozen so that every view
// draws the same instant. Also: no texel of the target overflows half-float, which is what used to break it (a
// narrow field at a dark sky's exposure put Sirius past 65504 and kept 17 % of its light at 0.2°).
//
// Sirius is a point at every field; Jupiter (opposition, January 2026) is a point at wide fields and a sunlit disc at
// narrow ones; Venus (November 2026) is a thin crescent at narrow ones. Each pixel takes the area integral of the
// profile, so the flux does not depend on where the source falls on the pixel grid.
//
//   node --experimental-strip-types checks/stars.mts
import assert from 'node:assert/strict';
import { tolerance } from '../spec/semantics.ts';
import { benign, launchChrome, startServer } from './browser.mts';

const FOVS_DEG = [120, 60, 10, 1, 0.2];
const OFFSETS: [number, number][] = [[0, 0], [0.25, 0], [0.5, 0], [0.75, 0], [0.5, 0.5], [0.25, 0.75]];
/**
 * A point (Sirius), a planet that becomes a full disc a few pixels across (Jupiter at opposition) and a thin crescent
 * (Venus a month after inferior conjunction, 18 % lit, before dawn: the case an analytic disc integral gets wrong).
 */
const TARGETS: Record<string, string> = {
  Sirius: 't=2026-01-14T23:00:00Z&lat=-17',
  Jupiter: 't=2026-01-14T23:00:00Z&lat=-17',
  Venus: 't=2026-11-20T04:30:00Z&lat=0',
};
const FLUX = tolerance('display.point.flux');
const CHROMA = tolerance('display.point.flux', 'chromaticity');

interface Row { target: string; fov: number; offset: string; flux: number; x: number; y: number; raw: number; finite: boolean }

const { server, url } = await startServer(5186);
const browser = await launchChrome();
const errors: string[] = [];
const rows: Row[] = [];
try {
  // 1280 × 800 device pixels: at 0.2° a pixel is 0.9″, smaller than the seeing.
  const page = await browser.newPage({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 2 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !benign(m.text())) errors.push(m.text()); });
  // One frame time for all views: the frame callback's timestamp is the scintillation clock.
  await page.addInitScript(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => raf((t) => cb((window as unknown as { frozen?: number }).frozen ?? t));
  });
  for (const [target, scene] of Object.entries(TARGETS)) {
    // Sirius and Jupiter under a dark sky (no Moon: the largest exposure), high in the south at 17° S; Venus 15° up
    // before dawn on the equator.
    await page.goto(`${url}?${scene}&lon=0&h=0&terrain=0&labels=0&rate=0&land=field&milkyway=0&look=${target}&fov=60`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
    assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
    rows.push(...await page.evaluate(async ({ target, fovs, offsets }) => {
      type R = {
        view: { pixelAngle: number }; targets: { width: number; height: number }; points: { radiance: number };
        readAdaptation(): Promise<Float32Array>; readScene(x: number, y: number, w: number, h: number, t: string): Promise<{ width: number; height: number; data: Float32Array }>;
      };
      const s = (window as unknown as { stellune: { renderer: R; state: { view: { azimuth: number; elevation: number; fov: number }; options: { darkSkyLimit: number } }; sky: { planets: { name: string; angularRadius: number }[] } } }).stellune;
      const r = s.renderer;
      const frame = () => new Promise(requestAnimationFrame);
      for (let i = 0; i < 6; i++) await frame();
      // One fixed instant of the scintillation clock (the same in every run), and only sources brighter than V = 0
      // visible, so that no neighbour shares the sprite (the eye's limit leaves Sirius's, Jupiter's and Venus's flux whole).
      (window as unknown as { frozen: number }).frozen = 123_456;
      s.state.options.darkSkyLimit = 0;
      const { azimuth, elevation } = s.state.view;
      const radius = s.sky.planets.find((p) => p.name.toLowerCase() === target.toLowerCase())?.angularRadius ?? 0;
      const out: Row[] = [];
      for (const fov of fovs) {
        s.state.view.fov = (fov * Math.PI) / 180;
        for (let i = 0; i < 2; i++) await frame();
        const pa = r.view.pixelAngle;
        for (const [dx, dy] of offsets) {
          s.state.view.azimuth = azimuth + (dx * pa) / Math.cos(elevation);
          s.state.view.elevation = elevation + dy * pa;
          for (let i = 0; i < 3; i++) await frame();
          const exposure = (await r.readAdaptation())[0]!;
          // The sprite's own extent (points.wgsl pointReach, from the peak the centre shows) and two pixels more for
          // the offset; a disc's radius and a pixel.
          const fwhm = Math.max(1.6, (2 / 206265) * Math.pow(1 / Math.sin(elevation), 0.6) / pa);
          const { width: W, height: H } = r.targets;
          const centre = await r.readScene(W / 2 - 2, H / 2 - 2, 5, 5, 'points');
          const peak = Math.max(...centre.data);
          const reach = Math.min(128, Math.max(3 * fwhm, 0.9805652 * fwhm * Math.sqrt(Math.max(Math.cbrt(peak / 1e-4) - 1, 0))));
          const half = Math.ceil((radius / pa >= 0.7 ? radius / pa + 1 : reach) + 2);
          const img = await r.readScene(W / 2 - half, H / 2 - half, 2 * half + 1, 2 * half + 1, 'points');
          // The stored texel is the value read back × exposure × s (pointScale.ts), before half-float.
          const scale = Math.min(1, 32768 / Math.max(exposure * r.points.radiance, 1e-30));
          let X = 0, Y = 0, Z = 0, raw = 0, finite = true;
          for (let i = 0; i < img.width * img.height; i++) {
            const [x, y, z, v] = [img.data[i * 4]!, img.data[i * 4 + 1]!, img.data[i * 4 + 2]!, img.data[i * 4 + 3]!];
            if (![x, y, z, v].every(Number.isFinite)) finite = false;
            X += x; Y += y; Z += z;
            raw = Math.max(raw, x * scale, y * scale, z * scale, v * scale);
          }
          // Σ L·ΔΩ with the centre pixel's solid angle (the source sits on the axis), lux.
          out.push({ target, fov, offset: `${dx},${dy}`, flux: (Y * pa * pa) / exposure, x: X / (X + Y + Z), y: Y / (X + Y + Z), raw, finite });
        }
      }
      return out;
    }, { target, fovs: FOVS_DEG, offsets: OFFSETS }));
  }
} finally {
  await browser.close();
  await server.close();
}

let failed = errors.length > 0;
for (const e of errors) console.log('page error:', e);
for (const target of Object.keys(TARGETS)) {
  const own = rows.filter((r) => r.target === target);
  const spread = (v: number[]) => Math.max(...v) / Math.min(...v) - 1;
  const range = (v: number[]) => Math.max(...v) - Math.min(...v);
  const flux = spread(own.map((r) => r.flux)), cx = range(own.map((r) => r.x)), cy = range(own.map((r) => r.y));
  const raw = Math.max(...own.map((r) => r.raw));
  const ok = flux <= FLUX && cx <= CHROMA && cy <= CHROMA && raw < 65504 && own.every((r) => r.finite);
  failed ||= !ok;
  console.log(`${target.padEnd(8)} flux spread ${(flux * 100).toFixed(2)} % (≤ ${(FLUX * 100).toFixed(1)}), chromaticity spread x ${cx.toFixed(4)} y ${cy.toFixed(4)} (≤ ${CHROMA}), largest texel ${raw.toExponential(2)}${ok ? '' : '  FAIL'}`);
  for (const fov of FOVS_DEG) {
    const f = own.filter((r) => r.fov === fov);
    console.log(`  ${String(fov).padStart(5)}°  E ${f.map((r) => r.flux.toExponential(4)).join(' ')}  x ${f[0]!.x.toFixed(4)} y ${f[0]!.y.toFixed(4)}  largest ${Math.max(...f.map((r) => r.raw)).toExponential(2)}`);
  }
}
if (failed) process.exit(1);
console.log('ok: point flux conserved across', FOVS_DEG.length, 'fields ×', OFFSETS.length, 'sub-pixel places');
