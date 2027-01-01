// Check physical quantities before encoding and the final image presented by WebGPU.
import assert from 'node:assert/strict';
import sharp from 'sharp';
import type { Sky } from '../src/astro/sky.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { RenderState as App } from '../src/render/frame.ts';

/** The renderer as the dev server exposes it (src/render/inspect.ts). */
type RenderState = App & Inspected;
import { tolerance } from '../spec/semantics.ts';
import { benign, launchChrome, startServer } from './browser.mts';

const { server, url } = await startServer(5185);
const browser = await launchChrome();
const errors: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 180 }, deviceScaleFactor: 1.5 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  const open = async (query: string) => {
    await page.goto(`${url}?${query}&terrain=0&labels=0&rate=0&el=90&land=field`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
      timeout: 180_000,
    });
    assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
  };

  // ASTM G173-03 AM1.5 direct normal. Zenith 48.19°, 340 DU, total AOD at 500 nm 0.084.
  // Convert to the model's boundary-layer AOD at 550 nm and remove its separate stratospheric term.
  const aod = 0.084 * (500 / 550) ** 1.3 - 0.006;
  await open(`t=2026-03-20T08:54:39Z&lat=0&lon=0&h=0&aod=${aod}&ozone=340&ev=6&screen=160&distance=1&fov=natural`);
  const day = await page.evaluate(async () => {
    const { renderer, sky, state } = (
      window as unknown as {
        stellune: {
          renderer: RenderState;
          sky: Sky;
          state: { view: { fov: number }; options: object };
        };
      }
    ).stellune;
    const a = await renderer.readAdaptation();
    const sum = a[4]! + a[5]! + a[6]!;
    const canvas = document.querySelector('canvas')!;
    return {
      lux: a[5]! * (sky.sun.distanceKm / 149597870.7) ** 2,
      x: a[4]! / sum,
      y: a[5]! / sum,
      elevation: (Math.asin(renderer.apparent(sky.sun.direction)[2]) * 180) / Math.PI,
      resolution: [canvas.width, canvas.height],
      fov: (state.view.fov * 180) / Math.PI,
      adapted: a[1]!,
      key: a[0]! * a[1]!,
      manual:
        !!document.querySelector('#ev, #screenDiagonal, #eyeDistance, #natural') ||
        'viewing' in state ||
        'compensation' in state.options,
    };
  });
  console.log('AM1.5 and display', day);
  assert.equal(day.manual, false);
  assert.deepEqual(day.resolution, [480, 270]);
  assert.ok(Math.abs(day.fov - 70) < 1e-6);
  // displayKey in adapt.wgsl: 0.18 at 50 cd/m², and above it as the cube root of the light.
  assert.ok(Math.abs(day.key / (0.18 * Math.cbrt(day.adapted / 50)) - 1) < 1e-4);
  assert.ok(Math.abs(day.elevation - 41.81) < 0.01);
  // Full-resolution ASTM G173 direct+circumsolar × CIE 1931 over 380–780 nm.
  // The renderer excludes the circumsolar aureole and narrow molecular absorption lines.
  assert.ok(Math.abs(day.lux / 97142.01 - 1) < tolerance('sun.illuminance'));
  const chromaticity = tolerance('sun.illuminance', 'chromaticity');
  assert.ok(Math.abs(day.x - 0.339092) < chromaticity && Math.abs(day.y - 0.350108) < chromaticity);

  // Cerro Paranal, moon below the horizon. Patat et al. (2006), Table 1, V, 95° ≤ solar zenith ≤ 105°.
  // https://www.aanda.org/articles/aa/pdf/2006/31/aa4992-06.pdf
  // Opened at night, for only then does the sky wait for the map of the Milky Way.
  await open('t=2026-08-12T23:55:00Z&lat=-24.6272&lon=-70.4042&h=2635&fov=20');
  const samples = await page.evaluate(async () => {
    const s = (window as unknown as { stellune: { renderer: RenderState; sky: Sky; state: { utcMs: number } } })
      .stellune;
    const canvas = document.querySelector('canvas')!;
    const result = [];
    // Back to dusk. Its light is far over what an eye used to the night can hold.
    s.state.utcMs = Date.UTC(2026, 7, 12, 22, 45);
    s.renderer.readapt();
    for (let i = 0; i < 10; i++) await new Promise(requestAnimationFrame);
    for (const minute of [0, 5, 10, 15, 20, 25, 30, 35, 40, 70]) {
      s.state.utcMs = Date.UTC(2026, 7, 12, 22, 45 + minute);
      s.renderer.invalidateSky();
      // Until its own sky is there, a frame shows the nearest that was kept.
      const map = s.renderer.skyMap as unknown as { stands: boolean };
      do await new Promise(requestAnimationFrame);
      while (map.stands);
      const scene = await s.renderer.readScene(canvas.width / 2 - 1, canvas.height / 2 - 1, 2, 2);
      const adaptation = await s.renderer.readAdaptation();
      const y = (scene.data[1]! + scene.data[5]! + scene.data[9]! + scene.data[13]!) / (4 * adaptation[13]!);
      result.push({
        sun: (Math.asin(s.sky.sun.direction[2]) * 180) / Math.PI,
        moon: s.sky.moon.direction[2],
        v: -2.5 * Math.log10(y / 108000), // approximate photopic cd/m² → V mag/arcsec²
      });
    }
    return result;
  });
  const night = samples.pop()!;
  assert.ok(night.sun < -18 && Math.abs(night.v - 21.7) < tolerance('sky.brightness.zenith', 'night'));
  let sumSquares = 0,
    worst = 0,
    previous = 0;
  for (const { sun, moon, v } of samples) {
    const d = -sun - 5;
    assert.ok(d >= 0 && d <= 10 && moon < 0 && v > previous);
    const error = v - (11.84 + 1.518 * d - 0.057 * d * d);
    console.log(`Sun ${sun.toFixed(2)}°: V ${v.toFixed(3)}, ${error.toFixed(3)} off`);
    sumSquares += error ** 2;
    worst = Math.max(worst, Math.abs(error));
    previous = v;
  }
  const rms = Math.sqrt(sumSquares / samples.length);
  console.log('Paranal V mag/arcsec²', { rms, worst, night: night.v });
  assert.ok(rms < tolerance('sky.brightness.zenith') && worst < tolerance('sky.brightness.zenith', 'twilight-worst'));

  // Kyba, Mohar & Posch (2017), https://doi.org/10.1093/astrogeo/atx025
  // Lower Austria, 23:25 CET, 2016-11-14. The paper reports clear air but no AOD or height.
  await open('t=2016-11-14T22:25:00Z&lat=47.7956&lon=16.1366&h=0&fov=70');
  const moonlight = await page.evaluate(async () => {
    const { renderer, sky } = (window as unknown as { stellune: { renderer: RenderState; sky: Sky } }).stellune;
    const a = await renderer.readAdaptation();
    const dir = renderer.apparent(sky.moon.direction);
    const direct = a[9]! * a[11]!;
    let normal = direct,
      horizontal = direct * dir[2];
    // Integrate the visible sky on both meter planes. The map contains only diffuse light.
    const n = 64;
    const columns = await Promise.all(Array.from({ length: n }, (_, i) => renderer.readColumn((i + 0.5) / n)));
    for (const [i, col] of columns.entries()) {
      const az = (2 * Math.PI * (i + 0.5)) / n;
      const rows = col.length / 4;
      for (let j = 0; j < rows / 2; j++) {
        const s = 1 - (2 * (j + 0.5)) / rows,
          e = (Math.PI / 2) * s ** 2;
        const dOmega = ((2 * Math.PI) / n) * ((2 * Math.PI * s) / rows) * Math.cos(e);
        const flux = col[4 * j + 1]! * dOmega;
        horizontal += flux * Math.sin(e);
        normal +=
          flux * Math.max(0, dir[2] * Math.sin(e) + Math.cos(e) * (dir[0] * Math.sin(az) + dir[1] * Math.cos(az)));
      }
    }
    return { elevation: (Math.asin(dir[2]) * 180) / Math.PI, horizontal, normal, direct };
  });
  console.log('Moonlight near Vienna, lx', moonlight);
  assert.ok(Math.abs(moonlight.elevation - 55.5) < 0.2);
  const lux = tolerance('moon.illuminance');
  assert.ok(Math.abs(moonlight.horizontal - 0.26) < lux && Math.abs(moonlight.normal - 0.3) < lux);

  // The same near-full Moon, zooming out without resetting the eye. Measure
  // the encoded image, including glare, tone mapping and the fractional DPR.
  await open('t=2026-08-28T22:00:00Z&look=moon&fov=0.8');
  await page.addStyleTag({ content: '#panel { display: none }' });
  const disc = [];
  for (const degrees of [0.8, 3, 10, 30, 70, 140]) {
    const radius = await page.evaluate(async (degrees) => {
      const { state, sky } = (window as unknown as { stellune: { state: { view: { fov: number } }; sky: Sky } })
        .stellune;
      const fov = (state.view.fov = (degrees * Math.PI) / 180);
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const canvas = document.querySelector('canvas')!;
      const pixel = Math.min((0.0213 * Math.PI) / 180, (2 * Math.tan(fov / 2)) / canvas.clientHeight);
      return ((sky.moon.angularRadius / pixel) * canvas.height) / canvas.clientHeight;
    }, degrees);
    const { data, info } = await sharp(await page.screenshot())
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const inside: number[] = [],
      outside: number[] = [];
    for (let j = 0; j < info.height; j++) {
      for (let i = 0; i < info.width; i++) {
        const r = Math.hypot(i + 0.5 - info.width / 2, j + 0.5 - info.height / 2) / radius;
        const green = data[3 * (j * info.width + i) + 1]!;
        if (r < 0.85) inside.push(green);
        if (r > 1.1 && r < 1.3) outside.push(green);
      }
    }
    const percentile = (values: number[], p: number) => values.sort((a, b) => a - b)[Math.floor(p * values.length)]!;
    const median = percentile(inside, 0.5),
      contrast = percentile(inside, 0.9) - percentile(inside, 0.1);
    const rim = percentile(outside, 0.9),
      peak = percentile(inside, 0.99);
    console.log('Full Moon, green channel', { degrees, median, contrast, rim, peak });
    assert.ok(contrast >= 15 && peak < 250 && median > rim + 35);
    disc.push(median);
  }
  assert.ok(Math.max(...disc) - Math.min(...disc) <= 12);

  // The dark half of a 10.9% crescent used to have a
  // second bright point at the centre, even though the radiance buffer was correct.
  await open('t=2026-12-12T14:50:00Z&look=moon&fov=3');
  await page.addStyleTag({ content: '#panel { display: none }' });
  // The eyepiece now meters only the twilight background. Let it settle before sampling.
  await page.waitForFunction(
    async () => {
      const { renderer } = (window as unknown as { stellune: { renderer: RenderState } }).stellune;
      return (await renderer.readAdaptation())[1]! > 0.39;
    },
    null,
    { timeout: 90_000 },
  );
  const axis = await page.evaluate(() => {
    const { sky, state } = (
      window as unknown as {
        stellune: {
          sky: Sky;
          state: { view: { azimuth: number; elevation: number; fov: number } };
        };
      }
    ).stellune;
    const { azimuth: az, elevation: el, fov } = state.view;
    const [x, y, z] = sky.moon.toSun;
    const dx = x * Math.cos(az) - y * Math.sin(az);
    const dy = (x * Math.sin(az) + y * Math.cos(az)) * Math.sin(el) - z * Math.cos(el);
    const radius = Math.tan(sky.moon.angularRadius) / (2 * Math.tan(fov / 2));
    return { dx, dy, scale: radius / Math.hypot(dx, dy) };
  });
  const { data, info } = await sharp(await page.screenshot())
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const green = (fraction: number) => {
    const offset = fraction * info.height * axis.scale;
    const x = Math.floor(info.width / 2 + axis.dx * offset);
    const y = Math.floor(info.height / 2 + axis.dy * offset);
    return data[(y * info.width + x) * 3 + 1]!;
  };
  const dark = green(-0.6),
    centre = green(0),
    inner = green(0.55);
  // Sample the lit chord across several texels. A single point can land in a dark mare.
  const crescent = Math.max(green(0.85), green(0.9), green(0.95));
  console.log('Crescent, green channel from night side toward Sun', { dark, centre, inner, crescent });
  assert.ok(Math.abs(dark - centre) < 10 && centre < inner + 5);
  assert.ok(crescent > 1.4 * inner && crescent < 250);
  // The eye sees earthshine beside a crescent: the night side is lighter than the sky next to it.
  const beside = green(-1.3);
  console.log('Earthshine over the sky beside it, green channel', { dark, beside });
  assert.ok(dark > beside + 8 && dark < 0.75 * crescent);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
