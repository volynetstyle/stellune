// The blind sweep of SWEEP.md.
//   node --experimental-transform-types lab/low-moon/sweep.mts events            out/events.json
//   node --experimental-transform-types lab/low-moon/sweep.mts render <series>   out/sweep_<series>.json, out/sweep/*.png
//   node --experimental-transform-types lab/low-moon/sweep.mts analyse           out/sweep.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { observeSky } from '../../src/astro/sky.ts';
import { instant } from '../../src/astro/time.ts';
import { DEG, type Vec3 } from '../../src/astro/vec.ts';
import { CLEAR_SKY } from '../../src/physics/atmosphere.ts';
import { placePhysics, placeRefraction } from '../../src/physics/place.ts';
import { project } from '../../src/render/projection.ts';
import { loadEphemeris } from '../../tests/helpers.ts';

const out = fileURLToPath(new URL('./out/', import.meta.url));
mkdirSync(`${out}sweep`, { recursive: true });
const SITE = { latitude: 50.4501, longitude: 30.5234, height: 179 };
const ALTITUDE = 0.25,
  WIDTH = 1852,
  HEIGHT = 852,
  FOV = 1.41,
  PATCH = 15;
const PLACES = ['centre', 'top', 'bottom', 'skyLeft', 'skyRight', 'glowLeft', 'glowRight'] as const;
type Place = (typeof PLACES)[number];
interface Event {
  series: number;
  month: number;
  full: string;
  utc: string;
  azimuth: number;
  sunAltitude: number;
  phase: number;
  distanceKm: number;
  shadow: boolean;
  places: Record<Place, [number, number]>;
}

async function events(): Promise<Event[]> {
  const ephemeris = loadEphemeris();
  const from = Date.UTC(2020, 11, 25),
    to = Date.UTC(2022, 0, 6);
  await ephemeris.prepare(instant(Date.UTC(2021, 6, 1)).tdbSec);
  await ephemeris.prepare(instant(from).tdbSec);
  await ephemeris.prepare(instant(to).tdbSec);
  const table = placeRefraction(placePhysics(SITE, 1.7, CLEAR_SKY));
  const sky = (ms: number) => observeSky(ephemeris, SITE, ms);
  const altitude = (ms: number) => Math.asin(sky(ms).moon.direction[2]);
  // The true altitude of a source seen at +0.25°.
  const wanted = ALTITUDE * DEG - table.at(ALTITUDE * DEG);
  const bisect = (a: number, b: number, up: (ms: number) => boolean) => {
    while (b - a > 200) {
      const m = (a + b) / 2;
      if (up(m)) a = m;
      else b = m;
    }
    return Math.round((a + b) / 2);
  };
  const sets: number[] = [],
    fulls: number[] = [];
  const step = 20 * 60_000;
  const elongation = (ms: number) => sky(ms).earthshine.phaseAngle;
  let last = altitude(from);
  for (let ms = from + step; ms < to; ms += step) {
    const h = altitude(ms);
    if (last > wanted && h <= wanted) sets.push(bisect(ms - step, ms, (t) => altitude(t) > wanted));
    last = h;
  }
  const wide = 6 * 3_600_000;
  for (let ms = from + wide; ms < to - wide; ms += wide) {
    const [a, b, c] = [elongation(ms - wide), elongation(ms), elongation(ms + wide)];
    if (b < a || b <= c || b < 2.5) continue;
    const t = bisect(ms - wide, ms + wide, (x) => elongation(x + 30_000) > elongation(x - 30_000));
    if (new Date(t).getUTCFullYear() === 2021) fulls.push(t);
  }
  return [0, -1, 1].flatMap((series) =>
    fulls.map((full, i): Event => {
      const near = sets.reduce((a, t, k) => (Math.abs(t - full) < Math.abs(sets[a]! - full) ? k : a), 0);
      const ms = sets[near + series]!,
        s = sky(ms),
        d = s.moon.direction,
        az = Math.atan2(d[0], d[1]),
        r = s.moon.angularRadius,
        h = Math.asin(d[2]);
      const view = { azimuth: az, elevation: ALTITUDE * DEG, fov: FOV * DEG };
      const at = (dAz: number, trueAltitude: number): [number, number] => {
        const e = table.apparentOf(trueAltitude),
          a = az + dAz;
        const v: Vec3 = [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), Math.sin(e)];
        return project(v, view, WIDTH, HEIGHT)!.map((x) => Math.round(x * 10) / 10) as [number, number];
      };
      return {
        series,
        month: i + 1,
        full: new Date(full).toISOString(),
        utc: new Date(ms).toISOString(),
        azimuth: (az / DEG + 360) % 360,
        sunAltitude: Math.asin(s.sun.direction[2]) / DEG,
        phase: s.moon.phaseAngle / DEG,
        distanceKm: s.moon.distanceKm,
        shadow: s.shadow !== undefined,
        places: {
          centre: at(0, h),
          top: at(0, h + 0.6 * r),
          bottom: at(0, h - 0.6 * r),
          skyLeft: at(-3 * r, h),
          skyRight: at(3 * r, h),
          glowLeft: at(-1.15 * r, h),
          glowRight: at(1.15 * r, h),
        },
      };
    }),
  );
}

type Colours = Record<Place, { scene: number[]; screen: number[] }>;
interface Point extends Event {
  altitudeInApp: number;
  colours: Colours;
}

async function render(series: number) {
  const { default: sharp } = await import('sharp');
  const { benign, launchChrome, startServer } = await import('../../checks/browser.mts');
  const list = (await events()).filter((e) => e.series === series);
  const { server, url } = await startServer(5187);
  const browser = await launchChrome();
  const points: Point[] = [],
    errors: string[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
    });
    const query = (e: Event) =>
      `t=${e.utc}&land=field&az=${e.azimuth.toFixed(5)}&el=${ALTITUDE}&fov=${FOV}&labels=0&rate=0`;
    await page.goto(`${url}?${query(list[0]!)}`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
      timeout: 300_000,
    });
    for (const e of list) {
      await page.evaluate(
        (q) => (window as unknown as { stellune: { show(q: string): Promise<void> } }).stellune.show(q),
        query(e),
      );
      await page.waitForTimeout(1500);
      const error = await page.evaluate(() => document.body.dataset.error);
      if (error) errors.push(error);
      const read = await page.evaluate(
        async ({ places, n }) => {
          const { renderer, sky } = (window as any).stellune;
          const scene: Record<string, number[]> = {};
          for (const [name, [x, y]] of Object.entries(places)) {
            // The Moon's disc is a target of its own, in cd/m²; the scene is scaled by adaptation[13] (inspect.ts).
            const [front, moon, a] = await Promise.all([
              renderer.readScene(x - n / 2, y - n / 2, n, n, 'scene'),
              renderer.readScene(x - n / 2, y - n / 2, n, n, 'lunar'),
              renderer.readAdaptation(),
            ]);
            const { width, height, data } = front;
            const mean = [0, 0, 0];
            for (let i = 0; i < width * height; i++)
              for (let c = 0; c < 3; c++)
                mean[c]! += (data[4 * i + c] / a[13] + moon.data[4 * i + c]) / (width * height);
            scene[name] = mean;
          }
          const m = renderer.apparent(sky.moon.direction, true);
          return {
            scene,
            size: [renderer.targets.width, renderer.targets.height],
            altitude: Math.asin(m[2]) * 57.29577951308232,
          };
        },
        { places: e.places, n: PATCH },
      );
      if (read.size[0] !== WIDTH || read.size[1] !== HEIGHT) throw new Error(`the scene is ${read.size.join(' × ')}`);
      const png = await page.screenshot({ path: `${out}sweep/${series}_${String(e.month).padStart(2, '0')}.png` });
      const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const colours = {} as Colours;
      for (const name of PLACES) {
        const [x, y] = e.places[name],
          x0 = Math.floor(x - PATCH / 2),
          y0 = Math.floor(y - PATCH / 2);
        // Mean of the linear light, so that a pixel's pattern does not bend the colour.
        const mean = [0, 0, 0];
        for (let j = 0; j < PATCH; j++)
          for (let i = 0; i < PATCH; i++)
            for (let c = 0; c < 3; c++)
              mean[c]! += linear(data[3 * ((y0 + j) * info.width + x0 + i) + c]!) / PATCH ** 2;
        colours[name] = { scene: read.scene[name]!, screen: mean };
      }
      points.push({ ...e, altitudeInApp: read.altitude, colours });
      console.log(series, e.month, e.utc, read.altitude.toFixed(4));
    }
  } finally {
    await browser.close();
    await server.close();
  }
  if (errors.length) throw new Error([...new Set(errors)].join('\n'));
  writeFileSync(`${out}sweep_${series}.json`, JSON.stringify(points, null, 1) + '\n');
}

const linear = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const xyz = ([r, g, b]: number[]) => [
  0.4123908 * r! + 0.3575843 * g! + 0.1804808 * b!,
  0.212639 * r! + 0.7151687 * g! + 0.0721923 * b!,
  0.0193308 * r! + 0.1191948 * g! + 0.9505322 * b!,
];
const uv = ([X, Y, Z]: number[]) => {
  const d = X! + 15 * Y! + 3 * Z!;
  return [(4 * X!) / d, (9 * Y!) / d] as [number, number];
};
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b),
    n = s.length;
  return n % 2 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2;
};
const ranks = (v: number[]) => v.map((x) => v.filter((y) => y < x).length + (v.filter((y) => y === x).length - 1) / 2);
function spearman(a: number[], b: number[]) {
  const [x, y] = [ranks(a), ranks(b)],
    m = (a.length - 1) / 2;
  let ab = 0,
    aa = 0,
    bb = 0;
  x.forEach((v, i) => {
    ab += (v - m) * (y[i]! - m);
    aa += (v - m) ** 2;
    bb += (y[i]! - m) ** 2;
  });
  return ab / Math.sqrt(aa * bb);
}

function analyse() {
  const D65 = uv([0.95047, 1, 1.08883]);
  const seen = uv(xyz([69, 39, 102].map(linear)));
  const length = Math.hypot(seen[0] - D65[0], seen[1] - D65[1]);
  const axis = [(seen[0] - D65[0]) / length, (seen[1] - D65[1]) / length] as const;
  const score = (c: readonly number[]) => (c[0]! - D65[0]) * axis[0] + (c[1]! - D65[1]) * axis[1];
  console.log('axis', axis, 'the witness', seen, 'scores', length.toFixed(4));
  const all = [-1, 0, 1].flatMap((s) => {
    const points = JSON.parse(readFileSync(`${out}sweep_${s}.json`, 'utf8')) as Point[];
    return points.map((p) => {
      const place = (name: Place) => ({
        scene: uv(p.colours[name].scene),
        screen: uv(xyz(p.colours[name].screen)),
      });
      const pair = (a: Place, b: Place, k: 'scene' | 'screen') => {
        const m = p.colours[a][k].map((v, c) => (v + p.colours[b][k][c]!) / 2);
        return uv(k === 'scene' ? m : xyz(m));
      };
      const both = (a: Place, b: Place) => ({ scene: pair(a, b, 'scene'), screen: pair(a, b, 'screen') });
      const uvs = {
        centre: place('centre'),
        top: place('top'),
        bottom: place('bottom'),
        sky: both('skyLeft', 'skyRight'),
        glow: both('glowLeft', 'glowRight'),
      };
      const s = {
        screen: score(uvs.centre.screen),
        scene: score(uvs.centre.scene),
        screenLessSky: score(uvs.centre.screen) - score(uvs.sky.screen),
        sceneLessSky: score(uvs.centre.scene) - score(uvs.sky.scene),
      };
      const { series, month, utc, sunAltitude, phase, distanceKm, shadow, altitudeInApp } = p;
      return { series, month, utc, sunAltitude, phase, distanceKm, shadow, altitudeInApp, uv: uvs, s };
    });
  });
  const f = (v: number, n = 4) => v.toFixed(n).padStart(n + 3);
  const july: Record<string, unknown> = {};
  for (const series of [0, -1, 1]) {
    const points = all.filter((p) => p.series === series);
    console.log(
      `\nseries ${series}: month, UTC, Sun, phase | centre u'v' screen, sky screen | centre scene, sky scene | s`,
    );
    for (const p of points)
      console.log(
        String(p.month).padStart(2),
        p.utc.slice(5, 16),
        f(p.sunAltitude, 1),
        f(p.phase, 1),
        p.shadow ? 'S' : ' ',
        '|',
        ...p.uv.centre.screen.map((v) => f(v, 3)),
        ' ',
        ...p.uv.sky.screen.map((v) => f(v, 3)),
        '|',
        ...p.uv.centre.scene.map((v) => f(v, 3)),
        ' ',
        ...p.uv.sky.scene.map((v) => f(v, 3)),
        '|',
        ...Object.values(p.s).map((v) => f(v)),
      );
    for (const key of ['screen', 'scene', 'screenLessSky', 'sceneLessSky'] as const) {
      const s = points.map((p) => p.s[key]),
        m = median(s),
        mad = 1.4826 * median(s.map((v) => Math.abs(v - m))),
        own = s[6]!,
        rank = 1 + s.filter((v) => v > own).length;
      const verdict = { rank, z: (own - m) / mad, extreme: rank === 1, alone: rank === 1 && (own - m) / mad > 3.5 };
      july[`${series} ${key}`] = verdict;
      console.log('  July,', key.padEnd(14), 'rank', rank, 'of 12, z', verdict.z.toFixed(2), JSON.stringify(verdict));
    }
  }
  const correlation = Object.fromEntries(
    (['screen', 'scene'] as const).map((k) => [
      k,
      spearman(
        all.map((p) => p.s[k]),
        all.map((p) => p.sunAltitude),
      ),
    ]),
  );
  console.log('\nSpearman of s with the Sun, 36 points:', correlation);
  writeFileSync(
    `${out}sweep.json`,
    JSON.stringify({ axis, witness: seen, july, correlation, points: all }, null, 1) + '\n',
  );
}

const [mode, series] = process.argv.slice(2);
if (mode === 'events') {
  const list = await events();
  writeFileSync(`${out}events.json`, JSON.stringify(list, null, 1) + '\n');
  for (const e of list)
    console.log(
      e.series,
      e.month,
      'full',
      e.full.slice(0, 16),
      'set',
      e.utc.slice(0, 19),
      'Sun',
      e.sunAltitude.toFixed(1),
      'phase',
      e.phase.toFixed(1),
      JSON.stringify(e.places),
    );
} else if (mode === 'render') await render(Number(series));
else analyse();
