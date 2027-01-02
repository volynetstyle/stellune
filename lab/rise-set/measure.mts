// How bodies rise and set in the picture: what light arrives of each at some heights, and what the display makes of it.
//   node --experimental-transform-types lab/rise-set/measure.mts [--build=../other] [--only=moon] [--fov=70]
// For each body and airless height of its centre: the physical luminance of the lit and the unlit part of its disc and of the
// sky beside it, the luma of the same pixels on the screen, its displayed size, whether it has a name. And a sheet of crops.
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { observeSky, starDirection, type Sky } from '../../src/astro/sky.ts';
import { DEG, type Vec3 } from '../../src/astro/vec.ts';
import { loadEphemeris } from '../../tests/helpers.ts';
import { benign, launchChrome, openSky, root } from '../../checks/browser.mts';
import { Builds } from '../../checks/measure.mts';
import type { RenderState } from '../../src/render/frame.ts';
import type { Inspected } from '../../src/render/inspect.ts';

const option = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
// The app opens there.
const SITE = { latitude: 50.4501, longitude: 30.5234, height: 180 };
const star = (ra: number, dec: number): Vec3 => [
  Math.cos(dec * DEG) * Math.cos(ra * DEG),
  Math.cos(dec * DEG) * Math.sin(ra * DEG),
  Math.sin(dec * DEG),
];
interface Case {
  from: string;
  /** Whether it rises in the next hours. */
  rises?: boolean;
  /** Its name on the screen. */
  name: string;
  at: (sky: Sky) => Vec3;
}
const moon = (sky: Sky) => sky.moon.direction;
const planet = (i: number) => (sky: Sky) => sky.planets[i]!.direction;
const CASES: Record<string, Case> = {
  'moon 34 % rises at night': { from: '2027-01-01T22:00Z', rises: true, name: 'Moon', at: moon },
  'moon full rises at dusk': { from: '2026-12-24T12:00Z', rises: true, name: 'Moon', at: moon },
  'moon gibbous sets at night': { from: '2026-12-20T20:00Z', name: 'Moon', at: moon },
  'moon half sets at night': { from: '2026-08-20T18:00Z', name: 'Moon', at: moon },
  'moon crescent sets at dusk': { from: '2026-12-12T14:30Z', name: 'Moon', at: moon },
  'moon eclipsed rises': { from: '2025-09-07T15:00Z', rises: true, name: 'Moon', at: moon },
  'sun sets': { from: '2026-06-21T15:30Z', name: 'Sun', at: (sky) => sky.sun.direction },
  'venus sets': { from: '2026-06-21T18:00Z', name: 'Venus', at: planet(1) },
  'sirius rises': { from: '2026-12-20T17:00Z', rises: true, name: 'Sirius', at: (s) => starDirection(s, star(101.287, -16.716), [0, 0, 0], 0) },
  'zubeneschamali rises': { from: '2027-01-01T22:00Z', rises: true, name: 'Zubeneschamali', at: (s) => starDirection(s, star(229.252, -9.383), [0, 0, 0], 0) },
};
const HEIGHTS = [12, 8, 5, 3, 2, 1, 0.3, 0, -0.3, -0.6, -0.8];
// An eclipse in all its depth is no rise: the exposure of a dim Moon is its law too.
const FOVS = option('fov')?.split(',').map(Number) ?? [70, 12];

const ephemeris = loadEphemeris();
async function timeAt({ from, rises, at }: Case, height: number) {
  const start = Date.parse(from),
    sine = Math.sin(height * DEG),
    step = 240_000;
  await ephemeris.prepare((start - Date.UTC(2000, 0, 1, 12)) / 1000);
  const z = (t: number) => at(observeSky(ephemeris, SITE, t))[2];
  for (let t = start; t < start + 12 * 3600_000; t += step) {
    let a = t,
      b = t + step;
    const over = (x: number) => z(x) > sine;
    if (rises ? over(a) || !over(b) : !over(a) || over(b)) continue;
    while (b - a > 500) {
      const m = (a + b) / 2;
      if (over(m) === over(a)) a = m;
      else b = m;
    }
    const d = at(observeSky(ephemeris, SITE, a));
    return { utcMs: Math.round(a), azimuth: Math.atan2(d[0], d[1]) / DEG, direction: d };
  }
}

const builds = new Builds(),
  browser = await launchChrome();
const out = `${root}checks/out/rise-set`;
mkdirSync(out, { recursive: true });
const errors: string[] = [];
const all: Record<string, unknown>[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1 });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !benign(m.text()) && errors.push(m.text()));
  const show = (q: string) =>
    page.evaluate((q) => (window as unknown as { stellune: { show(q: string): Promise<void> } }).stellune.show(q), q);
  await openSky(page, `${await builds.url(option('build') ?? root)}?t=2027-01-02T01:00:00Z&az=110&el=5&land=field&rate=0`);
  for (const fov of FOVS) {
    const rows: { name: string; crops: Buffer[]; heights: number[] }[] = [];
    for (const [name, c] of Object.entries(CASES)) {
      if (option('only') && !name.includes(option('only')!)) continue;
      const row = { name, crops: [] as Buffer[], heights: [] as number[] };
      rows.push(row);
      for (const height of HEIGHTS) {
        const time = await timeAt(c, height);
        if (!time) continue;
        await show(`t=${new Date(time.utcMs).toISOString()}&az=${time.azimuth}&el=${height}&fov=${fov}&rate=0&labels=1`);
        const m = await page.evaluate(
          async ({ direction, label }) => {
            const { renderer, sky, names } = (
              window as unknown as {
                stellune: { renderer: RenderState & Inspected; sky: Sky; names(): { text: string }[] };
              }
            ).stellune;
            const path = '/src/render/projection.ts',
              { projectInto } = (await import(path)) as typeof import('../../src/render/projection.ts');
            const at: [number, number] = [0, 0],
              apparent = [...renderer.apparent(direction as [number, number, number], true)] as [number, number, number],
              eye = await renderer.readAdaptation();
            const disc = renderer.frame.drawn(label.toLowerCase());
            projectInto(at, renderer.view, disc?.apparent ?? apparent);
            const body = disc?.angularRadius ?? 0;
            const radius = body / renderer.view.pixelAngle,
              half = Math.ceil(radius + 4),
              x = Math.floor(at[0]) - half,
              y = Math.floor(at[1]) - half,
              size = 2 * half + 1;
            const read = async (target: 'scene' | 'points' | 'lunar') =>
              [...(await renderer.readScene(x, y, size, size, target)).data].filter((_, i) => i % 4 === 1);
            return {
              at,
              radius,
              x,
              y,
              size,
              exposure: eye[0]!,
              adapted: eye[1]!,
              lunarExposure: eye[31]!,
              scene: (await read('scene')).map((v) => v / eye[13]!),
              points: (await read('points')).map((v) => v / eye[0]!),
              lunar: await read('lunar'),
              apparent: (Math.asin(apparent[2]) * 180) / Math.PI,
              physical: disc ? (label === 'Moon' ? sky.moon : sky.sun).angularRadius / renderer.view.pixelAngle : 0,
              named: names().some(({ text }) => text === label),
            };
          },
          { direction: time.direction, label: c.name },
        );
        const shot = await page.screenshot();
        if (fov === 70 && [5, 1, 0.3, 0, -0.3, -0.6].includes(height) && /sun|34/.test(name))
          writeFileSync(`${out}/${name.replace(/\W+/g, '-')}-${height}.png`, shot);
        const { data, info } = await sharp(shot).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const luma = (i: number) => {
          const px = m.x + (i % m.size),
            py = m.y + Math.floor(i / m.size),
            at = 3 * (py * info.width + px);
          return 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
        };
        const light = m.lunar.some((v) => v > 0) ? m.lunar : m.radius ? m.scene : m.points;
        const most = Math.max(...light),
          distance = (i: number) => Math.hypot(m.x + (i % m.size) + 0.5 - m.at[0], m.y + Math.floor(i / m.size) + 0.5 - m.at[1]);
        const all_ = light.map((_, i) => i),
          inside = all_.filter((i) => distance(i) < Math.max(1, 0.8 * m.radius)),
          lit = inside.filter((i) => light[i]! > 0.3 * most),
          unlit = inside.filter((i) => light[i]! < 0.02 * most && light[i]! > 0),
          beside = all_.filter((i) => distance(i) > m.radius + 1.5);
        const mean = (of: number[], v: (i: number) => number) => (of.length ? of.reduce((s, i) => s + v(i), 0) / of.length : NaN);
        const n = (v: number, digits = 3) => Number(v.toPrecision(digits));
        const line = {
          body: name,
          fov,
          height,
          apparent: n(m.apparent),
          'px drawn': n(2 * m.radius),
          'px true': n(2 * m.physical),
          'eye cd/m²': n(m.adapted),
          exposure: n(m.exposure),
          "Moon's": n(m.lunarExposure),
          'lit cd/m²': n(mean(lit, (i) => light[i]!)),
          'unlit cd/m²': n(mean(unlit, (i) => light[i]!)),
          'sky cd/m²': n(mean(beside, (i) => m.scene[i]!)),
          'lit luma': n(mean(lit, luma)),
          'unlit luma': n(mean(unlit, luma)),
          'sky luma': n(mean(beside, luma)),
          named: m.named,
        };
        all.push(line);
        const w = 84,
          h = 84,
          left = Math.max(0, Math.min(info.width - w, Math.round(m.at[0] - w / 2))),
          top = Math.max(0, Math.min(info.height - h, Math.round(m.at[1] - h / 2)));
        row.crops.push(
          await sharp(shot).extract({ left, top, width: w, height: h }).resize(168, 168, { kernel: 'nearest' }).png().toBuffer(),
        );
        row.heights.push(height);
      }
      console.log(`\n${name}, field ${fov}°`);
      console.table(all.filter((l) => l.body === name && l.fov === fov).map(({ body: _, fov: __, ...l }) => l));
    }
    const width = 172 * HEIGHTS.length,
      line = 190;
    const labels = rows.flatMap(({ name, heights }, j) =>
      heights.map(
        (h, i) =>
          `<text x="${172 * i + 4}" y="${line * j + 13}" font-size="12" fill="#fff" font-family="sans-serif">${i ? '' : name + ' '}${h}°</text>`,
      ),
    );
    await sharp({ create: { width, height: line * rows.length, channels: 3, background: '#222' } })
      .composite([
        ...rows.flatMap(({ crops }, j) => crops.map((input, i) => ({ input, left: 172 * i, top: line * j + 18 }))),
        { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${line * rows.length}">${labels.join('')}</svg>`), left: 0, top: 0 },
      ])
      .png()
      .toFile(`${out}/sheet-${fov}.png`);
  }
  writeFileSync(`${out}/table.json`, JSON.stringify(all, null, 1));
  if (errors.length) console.log('errors', [...new Set(errors)]);
} finally {
  await browser.close();
  await builds.close();
}
