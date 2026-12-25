// Transfer the disc-integrated irradiance through the actual HDR targets, then sample the diffuse night background.
import assert from 'node:assert/strict';
import type { Sky } from '../src/astro/sky.ts';
import type { Vec3 } from '../src/astro/vec.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import { tolerance } from '../spec/semantics.ts';
import type { Place } from '../src/render/state.ts';
import { benign, launchChrome, openSky, startServer } from './browser.mts';
import { discBeam } from './direct-beam.ts';

type App = {
  stellune: {
    renderer: RenderState & Inspected;
    sky: Sky;
    state: { utcMs: number; place: Place };
    show(query: string): Promise<void>;
  };
};
const { server, url } = await startServer(5198);
const browser = await launchChrome();
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 240 }, deviceScaleFactor: 1 });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
  });
  const FIXED = '&rate=0&labels=0&terrain=0';
  await openSky(page, url + '?t=2026-06-21T12:00:00Z&lat=45&lon=0&h=0' + FIXED);
  const open = (query: string) =>
    page.evaluate((q) => {
      holdFrames(false);
      return (window as unknown as App).stellune.show(q);
    }, query + FIXED);
  const maxDisc = { sun: 0, moon: 0, low: 0, 'low moon': 0, 'half moon': 0 };
  // A half Moon that has just risen: its light comes from one side of it. No limit is set for the meter there, which
  // knows the middle of the light and takes it as even around that.
  await open('t=2026-09-04T19:00:00Z&lat=45&lon=0&h=0');
  const rising = await page.evaluate(async () => {
    const app = (window as unknown as App).stellune;
    for (let i = 0; i < 100; i++) {
      if (app.renderer.apparent(app.sky.moon.direction)[2] > 0.02) return new Date(app.state.utcMs).toISOString();
      app.state.utcMs += 3 * 60_000;
      app.renderer.invalidateSky();
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
    throw Error('The Moon has not risen');
  });
  // At the horizon the disc is drawn as the air shows it: flattened, each pixel with what its own ray leaves. The meter
  // has the light of the whole disc, spread by the same rays (light.direct). They agree only if the flattening is counted
  // once: it takes 11 % at 1°.
  for (const [body, query, low] of [
    ['sun', 't=2026-06-21T12:00:00Z&lat=45&lon=0&h=0', false],
    ['moon', 't=2012-11-30T11:40:43Z&lat=31.68375&lon=-110.878&h=2367', false],
    ['moon', 't=2016-11-14T22:25:00Z&lat=47.7956&lon=16.1366&h=0', false],
    ['sun', 't=2026-06-21T19:28:00Z&lat=45&lon=0&h=0', true],
    ['sun', 't=2026-06-21T19:41:00Z&lat=45&lon=0&h=0', true],
    ['moon', 't=2026-08-28T19:00:00Z&lat=45&lon=0&h=0', true],
    ['moon', `t=${rising}&lat=45&lon=0&h=0`, true],
  ] as const) {
    // High up, switch off differential refraction so an unrefracted disc and its projected solid angle agree.
    await open(query + '&look=' + body + '&fov=1' + (low ? '' : '&refraction=0'));
    const disc = await page.evaluate(async (body) => {
      holdFrames(true);
      const { renderer, sky } = (window as unknown as App).stellune;
      const moon = body === 'moon';
      const [frame, a] = await Promise.all([
        renderer.readScene(0, 0, 320, 240, moon ? 'mask' : 'scene'),
        renderer.readAdaptation(),
      ]);
      const { data, width, height } = frame;
      const scale = (2 * Math.tan(Math.PI / 360)) / height;
      const r = Math.tan(sky[body].angularRadius);
      const signal = [0, 0, 0],
        annulus = [0, 0, 0];
      let core = 0,
        ring = 0,
        clipped = 0;
      for (let j = 0; j < height; j++)
        for (let i = 0; i < width; i++) {
          const rho = scale * Math.hypot(i + 0.5 - width / 2, j + 0.5 - height / 2);
          const inside = rho <= r + 2 * scale;
          if (!inside && (rho < r + 4 * scale || rho > r + 10 * scale)) continue;
          // cos(theta) dOmega for a rectilinear image on the plane normal to the central ray.
          const w = scale ** 2 / (1 + rho ** 2) ** 2;
          if (inside) core += w;
          else ring += w;
          for (let c = 0; c < 3; c++) {
            const value = data[(j * width + i) * 4 + c + Number(moon)]!;
            if (value >= 64960) clipped++;
            const sum = inside ? signal : annulus;
            sum[c] = sum[c]! + (value * w) / (moon ? 1 : a[13]!);
          }
        }
      const flux = signal.map((v, c) => v - (core * annulus[c]!) / ring);
      const meter = Array.from(a.slice(moon ? 8 : 4, moon ? 11 : 7));
      const l = renderer.frame.lighting,
        centre = sky[body].direction,
        bright = l.moonBrightAxis,
        size = Math.sin(sky[body].angularRadius);
      const part = (d: Vec3, share: number) => {
        const n = Math.hypot(...d);
        const from = d.map((v) => v / n) as Vec3;
        return [Math.asin(from[2]), Math.asin(renderer.apparent(from)[2]), share] as [number, number, number];
      };
      const across = [0, 1, 2].map((i) => {
        const j = (i + 1) % 3,
          k = (i + 2) % 3;
        return bright[j]! * centre[k]! - bright[k]! * centre[j]!;
      });
      const level = Math.hypot(centre[0], centre[1]);
      return {
        flux,
        meter,
        clipped,
        elevation: (Math.asin(renderer.apparent(centre)[2]) * 180) / Math.PI,
        lit: sky.moon.illuminatedFraction,
        irradiance: Array.from(l[body].irradiance),
        place: { ...(window as unknown as App).stellune.state.place },
        // The same light spread evenly over the disc, by eight chords; and in the 24 cells of the Moon that is drawn.
        even: Array.from({ length: 8 }, (_, i) => {
          const y = size * Math.cos(((i + 1) * Math.PI) / 9);
          const up = [(-centre[0] * centre[2]) / level, (-centre[1] * centre[2]) / level, level];
          return part(centre.map((v, c) => v + y * up[c]!) as Vec3, (2 / 9) * Math.sin(((i + 1) * Math.PI) / 9) ** 2);
        }),
        own: l.moonGlare
          .filter(([, , w]) => w > 0)
          .map(([x, y, w]) => part(centre.map((v, c) => v + size * (x * bright[c]! + y * across[c]!)) as Vec3, w)),
      };
    }, body);
    const relative = disc.flux.map((v, c) => v / disc.meter[c]! - 1);
    console.log(body, { flux: disc.flux, meter: disc.meter, elevation: disc.elevation, lit: disc.lit }, relative);
    if (low) {
      // By rays of its own: whether the picture is right does not depend on what the meter assumes of the disc.
      const off = (parts: [number, number, number][]) => {
        const light = discBeam(disc.place, disc.irradiance, parts);
        return disc.flux.map((v, c) => Number((100 * (v / light[c]! - 1)).toFixed(2)));
      };
      console.log('  the picture, % from an even disc of that light:', off(disc.even));
      if (body === 'moon')
        console.log('  the picture, % from a disc where the light lies as it is drawn:', off(disc.own));
    }
    assert.equal(disc.clipped, 0);
    assert.ok(
      (low ? disc.elevation > 0.6 && disc.elevation < 4 : disc.elevation > 20) && disc.meter.every((v) => v > 0),
    );
    const kind = !low ? body : body === 'sun' ? 'low' : disc.lit > 0.9 ? 'low moon' : 'half moon';
    maxDisc[kind] = Math.max(maxDisc[kind], ...relative.map(Math.abs));
  }

  // Lowest Moon among days 1–28 of each month at 04:42 UTC, near local midnight at Paranal.
  const days = [20, 19, 20, 18, 17, 15, 14, 12, 10, 9, 8, 9];
  await open('t=2026-01-20T04:42:00Z&lat=-24.6272&lon=-70.4042&h=2635&el=90&fov=20');
  const samples = await page.evaluate(async (days) => {
    const app = (window as unknown as App).stellune;
    const values = [];
    for (const [month, day] of days.entries()) {
      const t = Date.UTC(2026, month, day, 4, 42);
      app.state.utcMs = t;
      app.renderer.invalidateSky();
      app.renderer.readapt();
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const { sky, renderer } = app;
      if (sky.instant.utcMs !== t || sky.sun.direction[2] >= -0.31 || sky.moon.direction[2] >= 0)
        throw Error('Invalid dark-time sample ' + month);
      const [{ data }, adaptation] = await Promise.all([renderer.readScene(158, 118, 4, 4), renderer.readAdaptation()]);
      const scale = adaptation[13]!;
      let y = 0;
      for (let i = 1; i < data.length; i += 4) y += data[i]!;
      const l = renderer.frame.lighting;
      const e = l.enuToEcliptic;
      const b = Math.asin(l.enuToGalactic[2][2]);
      const dl = Math.acos(Math.cos(Math.atan2(e[1][2], e[0][2]) - l.sunEclipticLongitude));
      // Patat (2003), section 5. Zenith at local midnight satisfies the airmass and twilight cuts.
      const selected =
        Math.abs(b) > Math.PI / 18 && dl >= Math.PI / 2 && sky.moon.direction[2] <= -Math.sin(Math.PI / 10);
      values.push({ month: month + 1, selected, v: -2.5 * Math.log10(y / (16 * scale * 108000)) });
    }
    return values;
  }, days);
  const magnitudes = samples.filter((s) => s.selected).map((s) => s.v);
  const mean = magnitudes.reduce((a, b) => a + b) / magnitudes.length;
  const rms = Math.sqrt(magnitudes.reduce((a, b) => a + (b - mean) ** 2, 0) / magnitudes.length);
  console.log({ maxDisc, samples, mean, rms });
  assert.ok(magnitudes.length >= 6);
  assert.ok(Math.abs(mean - 21.61) < tolerance('sky.dark.paranal'));
  assert.ok(maxDisc.sun < tolerance('scene.discs'));
  for (const kind of ['moon', 'low', 'low moon'] as const)
    assert.ok(maxDisc[kind] < tolerance('scene.discs', kind), kind);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
