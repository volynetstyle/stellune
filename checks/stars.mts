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
import { bands, observe, xyzv } from '../spec/observation.ts';
import { atmosphereProfile, bandCoefficients, PROFILE_SAMPLES } from '../src/physics/atmosphere.ts';
import { placeColumn } from '../src/physics/place.ts';
import type { Place } from '../src/render/state.ts';
import type { Catalog } from '../src/astro/catalog.ts';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import { benign, launchChrome, startServer } from './browser.mts';

const FOVS_DEG = [120, 60, 10, 1, 0.2];
const OFFSETS: [number, number][] = [[0, 0], [0.25, 0], [0.5, 0], [0.75, 0], [0.5, 0.5], [0.25, 0.75]];
/**
 * A point (Sirius), a planet that becomes a full disc a few pixels across (Jupiter at opposition) and a thin crescent
 * (Venus a month after inferior conjunction, 18 % lit, before dawn: the case an analytic disc integral gets wrong).
 */
const TARGETS: Record<string, string> = {
  Vega: 't=2026-07-14T23:00:00Z&lat=45',
  Sirius: 't=2026-01-14T23:00:00Z&lat=-17',
  Jupiter: 't=2026-01-14T23:00:00Z&lat=-17',
  Venus: 't=2026-11-20T04:30:00Z&lat=0',
};
const FLUX = tolerance('display.point.flux');
const CHROMA = tolerance('display.point.flux', 'chromaticity');

interface Row { target: string; fov: number; offset: string; flux: number; x: number; y: number; raw: number; finite: boolean; channels: number[] }

// The profile and spectra are inputs. Integrate along the actual chord through successive shells,
// independent of the GPU's sampling grid, density interpolation, log means and transmittance lookup.
function directBeam(place: Place, mu: number, flux: number[]) {
  assert.ok(mu > 0);
  const { earthRadiusKm: R, observerKm: h } = placeColumn(place.site, place.eyeHeight);
  const { topKm, table } = atmosphereProfile(place.atmosphere);
  const { rayleigh, aerosol, ozone } = bandCoefficients(place.atmosphere);
  const impact2 = (R + h) ** 2 * (1 - mu ** 2);
  const column = [0, 0, 0];
  let last = (R + h) * mu;
  for (let i = 1; i < PROFILE_SAMPLES; i++) {
    const z = topKm * (i / (PROFILE_SAMPLES - 1)) ** 2;
    if (z <= h) continue;
    const next = Math.sqrt((R + z) ** 2 - impact2);
    for (let k = 0; k < 3; k++) column[k]! += (next - last) * (table[4 * i + k]! + table[4 * i + k - 4]!) / 2;
    last = next;
  }
  const tau = bands(b => rayleigh[b]! * column[0]! + aerosol[b]! * column[1]! + ozone[b]! * column[2]!);
  return xyzv(observe([
    { distance: Infinity, emission: [{ x: 0, y: 0, flux }] },
    { distance: 0, depth: () => tau },
  ], { x: 0, y: 0, width: 1, height: 1, pitch: 1 }));
}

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
    const sizes = target === 'Vega' ? [300, 400] : [400];
    for (const height of sizes) {
      await page.setViewportSize({ width: 640, height });
      // Sirius and Jupiter under a dark sky (no Moon: the largest exposure), high in the south at 17° S; Venus 15° up
      // before dawn on the equator.
      await page.goto(`${url}?${scene}&lon=0&h=0&terrain=0&labels=0&rate=0&land=field&milkyway=0&eye=0&look=${target}&fov=60`);
      await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
      assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
      const { samples, beam, height: rowsPx } = await page.evaluate(async ({ target, fovs, offsets }) => {
        const { SPRITE_CAP } = await import(new URL('/src/render/points.ts', location.href).href) as typeof import('../src/render/points.ts');
        const s = (window as unknown as { stellune: { renderer: RenderState & Inspected; catalog: Catalog;
          state: { place: Place; view: { azimuth: number; elevation: number; fov: number } }; sky: Sky } }).stellune;
        const r = s.renderer;
        const frame = () => new Promise(requestAnimationFrame);
        for (let i = 0; i < 6; i++) await frame();
        // Isolate the target in linear camera mode so neighbouring sprites cannot contribute to the integral.
        (window as unknown as { frozen: number }).frozen = 123_456;
        const planet = s.sky.planets.findIndex((p) => p.name.toLowerCase() === target.toLowerCase());
        if (planet >= 0) r.points.probe = { body: planet };
        else {
          const { lookup, isStar } = await import(new URL('/src/astro/catalog.ts', location.href).href) as typeof import('../src/astro/catalog.ts');
          const star = lookup(s.catalog, target)[0];
          if (star === undefined || !isStar(s.catalog, star)) throw new Error(`Missing test star ${target}`);
          r.points.probe = { star };
        }
        const { azimuth, elevation } = s.state.view;
        const radius = s.sky.planets[planet]?.angularRadius ?? 0;
        const body = r.frame.lighting.planets[planet];
        const beam = body && { mu: r.apparent(body.direction)[2], flux: Array.from(body.irradiance),
          place: JSON.parse(JSON.stringify(s.state.place)) as Place };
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
            // Integrate the whole sprite, including the taper, the disc edge and the sub-pixel offset.
            const { width: W, height: H } = r.targets!;
            const half = Math.ceil(Math.max(SPRITE_CAP, radius / pa + 1) + 2);
            const img = await r.readScene(W / 2 - half, H / 2 - half, 2 * half + 1, 2 * half + 1, 'points');
            // The stored texel is the value read back × exposure × s (points.ts), before half-float.
            const scale = Math.min(1, 32768 / Math.max(exposure * r.points.radiance, 1e-30));
            let X = 0, Y = 0, Z = 0, V = 0, raw = 0, finite = true;
            for (let i = 0; i < img.width * img.height; i++) {
              const [x, y, z, v] = [img.data[i * 4]!, img.data[i * 4 + 1]!, img.data[i * 4 + 2]!, img.data[i * 4 + 3]!];
              if (![x, y, z, v].every(Number.isFinite)) finite = false;
              X += x; Y += y; Z += z; V += v;
              raw = Math.max(raw, x * scale, y * scale, z * scale, v * scale);
            }
            // Σ L·ΔΩ with the centre pixel's solid angle (the source sits on the axis), lux.
            const channels = [X, Y, Z, V].map(c => c * pa ** 2 / exposure);
            out.push({ target, fov, offset: `${dx},${dy}`, flux: channels[1]!, channels, x: X / (X + Y + Z), y: Y / (X + Y + Z), raw, finite });
          }
        }
        return { samples: out, beam, height: r.targets!.height };
      }, { target, fovs: FOVS_DEG, offsets: OFFSETS });
      assert.equal(rowsPx, 2 * height);
      rows.push(...samples);
      if (target === 'Jupiter' || target === 'Venus') {
        assert.ok(beam);
        const expected = directBeam(beam.place, beam.mu, beam.flux);
        const error = Math.max(...samples.flatMap(s => s.channels.map((v, i) => Math.abs(v / expected[i]! - 1))));
        console.log(target, 'absolute XYZV worst relative error', error);
        assert.ok(error <= tolerance('observation.beam'), target + ' absolute beam error ' + error);
      }
    }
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
  const ok = own.length === FOVS_DEG.length * OFFSETS.length * (target === 'Vega' ? 2 : 1) && flux <= FLUX && cx <= CHROMA && cy <= CHROMA && raw < 65504 &&
    own.every((r) => r.finite && r.flux > 0);
  failed ||= !ok;
  console.log(`${target.padEnd(8)} flux spread ${(flux * 100).toFixed(2)} % (≤ ${(FLUX * 100).toFixed(1)}), chromaticity spread x ${cx.toFixed(4)} y ${cy.toFixed(4)} (≤ ${CHROMA}), largest texel ${raw.toExponential(2)}${ok ? '' : '  FAIL'}`);
  for (const fov of FOVS_DEG) {
    const f = own.filter((r) => r.fov === fov);
    console.log(`  ${String(fov).padStart(5)}°  E ${f.map((r) => r.flux.toExponential(4)).join(' ')}  x ${f[0]!.x.toFixed(4)} y ${f[0]!.y.toFixed(4)}  largest ${Math.max(...f.map((r) => r.raw)).toExponential(2)}`);
  }
}
if (failed) process.exit(1);
console.log('ok: point flux conserved across', FOVS_DEG.length, 'fields ×', OFFSETS.length, 'sub-pixel places');
