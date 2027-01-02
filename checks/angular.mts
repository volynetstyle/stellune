// The invariant of the observed field: a body's angular size belongs to the sky, not to the camera.
//
// The app renders with ?geometry=1. R, G are the physical caps of the Moon and the Sun, B, A their discs as they are drawn:
// larger in a wide view, as large on the skyline as above, and risen by the share by which the body has.
// c = clamp((α − ∠(ray, centre)) / pixelAngle + ½), α = asin(R/d). Rays are rebuilt from pixel positions through
// src/render/projection.ts (the same family as the shaders), and two measurements must hold at every field of view,
// resolution and place in the image:
//  - edges (model-free): for each row and column crossing a limb, the ½ crossing interpolated between pixel centres
//    is a ray at α from the body's centre, to a small fraction of a pixel;
//  - ramp (exact): every partly covered pixel puts the limb at ∠(ray, centre) + (c − ½)·pixelAngle = α, to the
//    half-float precision of the target. This one sees arcsecond errors in the shaders' trigonometry.
//
//   node --experimental-strip-types checks/angular.mts
import { tolerance } from '../spec/semantics.ts';
import { launchChrome, openSky, startServer } from './browser.mts';

const VIEWPORTS: [number, number][] = [
  [1280, 720],
  [800, 800],
  [720, 1280],
];
const FOVS_DEG = [0.5, 2, 10, 30, 60, 90, 140];
/**
 * Worst and mean absolute error, in centre pixel angles. Edges: interpolation across a 1 px ramp. Ramp: float16
 * coverage, or the float32 resolution of a unit vector (~1e-7 rad) when a pixel is only an arcsecond or two.
 */
const EDGE_MAX_PX = tolerance('display.limb'),
  EDGE_MEAN_PX = tolerance('display.limb', 'edge-mean');
const RAMP_MAX_PX = tolerance('display.limb', 'ramp'),
  RAMP_MAX_ARCSEC = tolerance('display.limb.fine');
/** `low` is about the time at which it crosses the horizon. */
const BODIES = [
  { name: 'moon', channel: 0, radiusKm: 1737.4, time: '2026-08-28T22:00:00Z', low: '2026-08-28T17:20:00Z' },
  { name: 'sun', channel: 1, radiusKm: 695_700, time: '2026-06-21T09:30:00Z', low: '2026-06-21T18:05:00Z' },
];

interface Measurement {
  body: string;
  viewport: string;
  fov: number;
  placement: string;
  alphaArcsec: number;
  alphaExpectedArcsec: number;
  diameterPx: number;
  pixelArcsec: number;
  edges: number;
  maxErrorPx: number;
  meanErrorPx: number;
  ramp: number;
  rampMaxPx: number;
}

const { server, url } = await startServer(5184);
const browser = await launchChrome();
const results: Measurement[] = [];
const failures: string[] = [];
try {
  // One page: what is measured follows from the sky, the size of the view and its field alone.
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  let what = '';
  page.on('console', (m) => {
    if (m.type() === 'error') failures.push(`${what}: ${m.text().slice(0, 300)}`);
  });
  page.on('pageerror', (e) => failures.push(`${what}: ${e.message}`));
  let opened = false;
  for (const body of BODIES) {
    const scene = `t=${body.time}&look=${body.name}&fov=2&refraction=0&terrain=0&milkyway=0&glare=0&labels=0&geometry=1&rate=0`;
    for (const [width, height] of body.name === 'moon' ? VIEWPORTS : VIEWPORTS.slice(0, 1)) {
      what = `${body.name} ${width}×${height}`;
      await page.setViewportSize({ width, height });
      if (!opened) {
        await openSky(page, `${url}?${scene}&land=field`);
        opened = true;
      }
      const measured = (await page.evaluate(measure, { scene, size: [width, height], fovs: FOVS_DEG, body })) as
        Measurement[] | string;
      if (typeof measured === 'string') failures.push(`${what}: ${measured}`);
      else for (const m of measured) results.push({ ...m, viewport: `${width}×${height}` });
    }
  }
} finally {
  await browser.close();
  await server.close();
}

for (const r of results) {
  const line =
    `${r.body.padEnd(4)} ${r.viewport.padEnd(9)} fov ${String(r.fov).padStart(5)}° ${r.placement.padEnd(8)} ` +
    `α ${r.alphaArcsec.toFixed(2)}″ (asin R/d ${r.alphaExpectedArcsec.toFixed(2)}″) · ${r.diameterPx.toFixed(1).padStart(7)} px · ` +
    `${String(r.edges).padStart(4)} edges max ${r.maxErrorPx.toFixed(3)} mean ${r.meanErrorPx.toFixed(3)} px · ` +
    `${String(r.ramp).padStart(4)} ramp max ${r.rampMaxPx.toFixed(4)} px (${(r.rampMaxPx * r.pixelArcsec).toFixed(3)}″)`;
  console.log(line);
  if (Math.abs(r.alphaArcsec - r.alphaExpectedArcsec) > 1e-3) failures.push(`${line}\n  α differs from asin(R/d)`);
  if (r.edges < 4 || r.ramp < 4) failures.push(`${line}\n  too few limb pixels`);
  if (r.maxErrorPx > EDGE_MAX_PX || r.meanErrorPx > EDGE_MEAN_PX)
    failures.push(`${line}\n  edge rays are not at α from the centre`);
  if (r.rampMaxPx > Math.max(RAMP_MAX_PX, RAMP_MAX_ARCSEC / r.pixelArcsec))
    failures.push(`${line}\n  limb pixels do not put the limb at α`);
}
if (failures.length || !results.length) {
  console.error(failures.join('\n') || 'no measurements');
  process.exit(1);
}
console.log(
  `ok: ${results.length} views, every disc edge at α from its centre, and the drawn discs rise as the bodies do`,
);

/** Runs in the page. */
async function measure({
  scene,
  size,
  fovs,
  body,
}: {
  scene: string;
  size: number[];
  fovs: number[];
  body: { name: string; channel: number; radiusKm: number; low: string };
}) {
  type V3 = [number, number, number];
  const projectionModule: string = '/src/render/projection.ts'; // served by Vite
  const P = (await import(/* @vite-ignore */ projectionModule)) as typeof import('../src/render/projection.ts');
  const vecModule: string = '/src/astro/vec.ts';
  const { angle } = (await import(/* @vite-ignore */ vecModule)) as typeof import('../src/astro/vec.ts');
  const s = (window as unknown as { stellune: { renderer: any; state: any; sky: any; show(q: string): Promise<void> } })
    .stellune;
  const canvas = document.getElementById('sky') as HTMLCanvasElement;
  /** Lets the app draw this many frames. It draws none while they are read and measured. */
  const frames = (n: number) =>
    new Promise<void>((done) => {
      holdFrames(false);
      const step = () => {
        if (--n > 0) return void requestAnimationFrame(step);
        holdFrames(true);
        done();
      };
      requestAnimationFrame(step);
    });
  // The first page says of itself when it is ready. Every other scene is a change of it.
  holdFrames(false);
  if (!document.body.dataset.error) await s.show(scene);
  if (document.body.dataset.error) return document.body.dataset.error;
  const shape = () => Math.abs((canvas.width / canvas.height) * (size[1]! / size[0]!) - 1);
  for (let i = 0; i < 20 && shape() > 0.01; i++) await frames(1);
  if (shape() > 0.01) throw new Error(`a canvas of ${canvas.width} × ${canvas.height}`);
  interface Target {
    direction: V3;
    angularRadius: number;
    distanceKm: number;
  }
  const target = s.sky[body.name] as Target;
  const centre = target.direction,
    alpha = target.angularRadius;
  const DEG = Math.PI / 180,
    ARCSEC = DEG / 3600;
  // At the CSS reference distance the disc spans about 24 pixels. Close-ups resolve a larger disc. These viewports use one
  // device pixel per CSS pixel.
  const drawnRadius = (alpha: number, pixel: number) => Math.max(alpha, (pixel * alpha) / (0.021316 * DEG));
  /** Every partly covered pixel of the drawn disc puts its limb `radius` from `middle`, to `error` radians. */
  const checkDrawn = (
    img: { data: ArrayLike<number>; width: number; height: number },
    at: [number, number],
    pixel: number,
    middle: V3,
    radius: number,
    bound: number,
    where: string,
  ) => {
    let limb = 0;
    for (let j = 0; j < img.height; j++)
      for (let i = 0; i < img.width; i++) {
        const b = img.data[(j * img.width + i) * 4 + body.channel + 2]!;
        if (b <= 0.02 || b >= 0.98) continue;
        const ray = P.unproject(at[0] + i + 0.5, at[1] + j + 0.5, s.state.view, canvas.width, canvas.height);
        const error = Math.abs(angle(ray, middle) + (b - 0.5) * pixel - radius);
        if (error > bound) throw new Error(`The drawn ${body.name} ${where}: its limb is ${error / pixel} px off`);
        limb++;
      }
    if (limb < 4) throw new Error(`The drawn ${body.name} ${where} has no limb`);
  };
  const out = [];
  for (const fovDeg of fovs) {
    for (const placement of ['centre', 'off-axis']) {
      const view = s.state.view;
      view.fov = fovDeg * DEG;
      view.azimuth = Math.atan2(centre[0], centre[1]);
      view.elevation = Math.asin(centre[2]);
      await frames(2);
      const W = canvas.width,
        H = canvas.height;
      if (placement === 'off-axis') {
        // Turn the view until the body sits at (0.75 W, 0.3 H), toward a corner, where wide projections stretch.
        for (let i = 0; i < 8; i++) {
          const d = P.unproject(0.75 * W, 0.3 * H, view, W, H);
          view.azimuth += Math.atan2(centre[0], centre[1]) - Math.atan2(d[0], d[1]);
          view.elevation += Math.asin(centre[2]) - Math.asin(d[2]);
        }
      }
      await frames(3);
      const pixel = P.centrePixelAngle(view.fov, H);
      const c = P.project(centre, view, W, H)!;
      const shown = drawnRadius(alpha, pixel);
      const reach = Math.ceil((2.5 * shown) / pixel) + 4;
      const x0 = Math.max(0, Math.floor(c[0]) - reach),
        y0 = Math.max(0, Math.floor(c[1]) - reach);
      const img = await s.renderer.readScene(x0, y0, 2 * reach + 1, 2 * reach + 1);
      const v = (i: number, j: number) => img.data[(j * img.width + i) * 4 + body.channel] as number;
      const errors: number[] = [];
      // The wide-view enhancement must not alter the physical channel. Check the rendered
      // radius separately even for a disc spanning only a few pixels.
      checkDrawn(img, [x0, y0], pixel, centre, shown, Math.max(0.01 * pixel, 0.05 * ARCSEC), `at ${fovDeg}°`);
      let ramp = 0,
        rampMax = 0;
      for (let j = 0; j < img.height; j++) {
        for (let i = 0; i < img.width; i++) {
          const a = v(i, j);
          if (a <= 0.02 || a >= 0.98) continue;
          const ray = P.unproject(x0 + i + 0.5, y0 + j + 0.5, { ...view }, W, H);
          const limb = angle(ray, centre) + (a - 0.5) * pixel;
          rampMax = Math.max(rampMax, Math.abs(limb - alpha) / pixel);
          ramp++;
        }
      }
      let minX = Infinity,
        maxX = -Infinity;
      const edge = (x: number, y: number) => {
        const ray = P.unproject(x, y, { ...view }, W, H);
        errors.push((angle(ray, centre) - alpha) / pixel);
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
      };
      // Crossings of ½ between neighbouring pixel centres; only steep ones, where the edge runs across the row.
      for (let j = 0; j < img.height; j++) {
        for (let i = 0; i + 1 < img.width; i++) {
          const a = v(i, j),
            b = v(i + 1, j);
          if ((a - 0.5) * (b - 0.5) < 0 && Math.abs(b - a) > 0.5)
            edge(x0 + i + 0.5 + (0.5 - a) / (b - a), y0 + j + 0.5);
        }
      }
      for (let i = 0; i < img.width; i++) {
        for (let j = 0; j + 1 < img.height; j++) {
          const a = v(i, j),
            b = v(i, j + 1);
          if ((a - 0.5) * (b - 0.5) < 0 && Math.abs(b - a) > 0.5) {
            const ray = P.unproject(x0 + i + 0.5, y0 + j + 0.5 + (0.5 - a) / (b - a), { ...view }, W, H);
            errors.push((angle(ray, centre) - alpha) / pixel);
          }
        }
      }
      out.push({
        body: body.name,
        viewport: '',
        fov: fovDeg,
        placement,
        alphaArcsec: alpha / ARCSEC,
        alphaExpectedArcsec: Math.asin(body.radiusKm / target.distanceKm) / ARCSEC,
        diameterPx: maxX - minX,
        pixelArcsec: pixel / ARCSEC,
        edges: errors.length,
        maxErrorPx: errors.reduce((m, e) => Math.max(m, Math.abs(e)), 0),
        meanErrorPx: errors.reduce((m, e) => m + Math.abs(e), 0) / Math.max(1, errors.length),
        ramp,
        rampMaxPx: rampMax,
      });
    }
  }
  // On the horizon. Without the air and the land it is that of the sphere, a little under the level of the eye.
  for (const share of [0.2, 0.8]) {
    const now = () => s.sky[body.name] as Target,
      horizon = () => Math.asin(s.renderer.frame.horizonSin);
    /** How much too high it stands for that share of its diameter to have risen. */
    const over = async (utcMs: number) => {
      s.state.utcMs = utcMs;
      await frames(3);
      const { direction, angularRadius } = now();
      return Math.asin(direction[2]) - horizon() - (2 * share - 1) * angularRadius;
    };
    let t = Date.parse(body.low),
      e = await over(t),
      rate = (e - (await over(t - 60_000))) / 60_000;
    for (let i = 0; i < 6 && Math.abs(e) > 0.1 * ARCSEC; i++) {
      const before = { t, e };
      t -= e / rate;
      e = await over(t);
      if (Math.abs(t - before.t) > 1000) rate = (e - before.e) / (t - before.t);
    }
    if (Math.abs(e) > ARCSEC) throw new Error(`The ${body.name} is not found on the horizon`);
    const { direction, angularRadius } = now();
    for (const fovDeg of [60, 90]) {
      const view = s.state.view;
      view.fov = fovDeg * DEG;
      view.azimuth = Math.atan2(direction[0], direction[1]);
      view.elevation = 0;
      await frames(3);
      const W = canvas.width,
        H = canvas.height,
        pixel = P.centrePixelAngle(view.fov, H),
        shown = drawnRadius(angularRadius, pixel),
        height = horizon() + (2 * share - 1) * shown,
        level = Math.cos(height) / Math.hypot(direction[0], direction[1]),
        middle: V3 = [direction[0] * level, direction[1] * level, Math.sin(height)];
      const [x, y] = P.project(middle, view, W, H)!,
        reach = Math.ceil(shown / pixel) + 6,
        at: [number, number] = [Math.floor(x) - reach, Math.floor(y) - reach],
        img = await s.renderer.readScene(at[0], at[1], 2 * reach + 1, 2 * reach + 1);
      // The disc is lifted along the vertical through each pixel, which is not quite the one through its middle.
      checkDrawn(img, at, pixel, middle, shown, 0.05 * pixel, `with ${share} of it risen, at ${fovDeg}°`);
    }
  }
  return out;
}
