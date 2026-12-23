// The violet window of SURFACE.md.
//   node --experimental-transform-types lab/low-moon/surface.mts places                  the 155 places
//   node --experimental-transform-types lab/low-moon/surface.mts render <moon> <half>    out/surface/<moon>_<half>.json
//   node --experimental-transform-types lab/low-moon/surface.mts analyse                 out/surface.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { observeSky } from '../../src/astro/sky.ts';
import { instant } from '../../src/astro/time.ts';
import { cross, DEG, dot, scale, unit, type Vec3 } from '../../src/astro/vec.ts';
import { CLEAR_SKY } from '../../src/physics/atmosphere.ts';
import { placePhysics, placeRefraction } from '../../src/physics/place.ts';
import type { RefractionTable } from '../../src/physics/refraction.ts';
import { project } from '../../src/render/projection.ts';
import { loadEphemeris } from '../../tests/helpers.ts';
import { linear, score, uv, xyz } from './colour.mts';

const out = fileURLToPath(new URL('./out/', import.meta.url));
mkdirSync(`${out}surface`, { recursive: true });
const SUN = [-18, -17, ...Array.from({ length: 25 }, (_, i) => -16 + i / 2), -3, -2, -1, 0];
const MOON = [0.25, 1, 2, 4, 8];
const WIDTH = 1852,
  HEIGHT = 852,
  FOV = 1.41,
  PATCH = 15;
const PLACES = ['centre', 'top', 'bottom', 'skyLeft', 'skyRight', 'glowLeft', 'glowRight'] as const;
type Place = (typeof PLACES)[number];
interface Station {
  sun: number;
  moon: number;
  utc: string;
  latitude: number;
  longitude: number;
  azimuth: number;
  between: number;
  phase: number;
  distanceKm: number;
  places: Record<Place, [number, number]>;
}

const site = (latitude: number, longitude: number) => ({ latitude, longitude, height: 179 });

async function stations(only?: number): Promise<Station[]> {
  const ephemeris = loadEphemeris();
  await ephemeris.prepare(instant(Date.UTC(2021, 6, 20)).tdbSec);
  const sky = (la: number, lo: number, ms: number) => observeSky(ephemeris, site(la, lo), ms);
  // The phase at the Moon is close to 180° less the Earth's; it falls through 20° before the full moon of July 24.
  const phase = (ms: number) => 180 - sky(0, 0, ms).earthshine.phaseAngle / DEG;
  let a = Date.UTC(2021, 6, 20),
    b = Date.UTC(2021, 6, 23);
  while (b - a > 500) {
    const m = (a + b) / 2;
    if (phase(m) > 20) a = m;
    else b = m;
  }
  const ms = Math.round(a / 1000) * 1000;
  // Altitudes give the sub-solar and sub-lunar points: the direction of a body from any place, on the Earth's axes.
  const axes = (la: number, lo: number, v: Vec3): Vec3 => {
    const [p, l] = [la * DEG, lo * DEG];
    const e: Vec3 = [-Math.sin(l), Math.cos(l), 0],
      n: Vec3 = [-Math.sin(p) * Math.cos(l), -Math.sin(p) * Math.sin(l), Math.cos(p)],
      u: Vec3 = [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
    return [0, 1, 2].map((i) => e[i]! * v[0] + n[i]! * v[1] + u[i]! * v[2]) as Vec3;
  };
  const o = sky(0, 0, ms);
  const s = unit(axes(0, 0, o.sun.direction)),
    m = unit(axes(0, 0, o.moon.direction));
  const tables = new Map<number, RefractionTable>();
  const table = (la: number) => {
    const key = Math.round(la);
    if (!tables.has(key)) tables.set(key, placeRefraction(placePhysics(site(la, 0), 1.7, CLEAR_SKY)));
    return tables.get(key)!;
  };
  const altitudes = (la: number, lo: number) => {
    const k = sky(la, lo, ms);
    return [Math.asin(k.sun.direction[2]) / DEG, Math.asin(k.moon.direction[2]) / DEG] as const;
  };
  /** Of a source seen at the altitude h, degrees. */
  const refraction = (la: number, h: number) => table(la).at(h * DEG) / DEG;
  const solve = (hs: number, hm: number, side: number) => {
    // On a sphere: n·s and n·m given.
    const [x, y, c] = [
        Math.sin(hs * DEG),
        Math.sin((hm + 0.95 * Math.cos(hm * DEG) - refraction(0, hm)) * DEG),
        dot(s, m),
      ],
      k = 1 - c * c;
    const p = (x - c * y) / k,
      q = (y - c * x) / k,
      w = cross(s, m);
    const rest = Math.sqrt(Math.max(0, (1 - (p * x + q * y)) / k));
    const n = [0, 1, 2].map((i) => p * s[i]! + q * m[i]! + side * rest * w[i]!) as Vec3;
    let la = Math.asin(n[2]) / DEG,
      lo = Math.atan2(n[1], n[0]) / DEG;
    // Then Newton on what the app will see: the ellipsoid, parallax and refraction.
    for (let i = 0; i < 40; i++) {
      const f = altitudes(la, lo);
      const e = [f[0] - hs, f[1] - hm + refraction(la, hm)] as const;
      if (Math.hypot(...e) < 1e-4) break;
      const h = 0.05,
        u = altitudes(la + h, lo),
        v = altitudes(la, lo + h);
      const [A, B, C, D] = [(u[0] - f[0]) / h, (v[0] - f[0]) / h, (u[1] - f[1]) / h, (v[1] - f[1]) / h];
      const det = A * D - B * C;
      const dLa = (D * e[0] - B * e[1]) / det,
        dLo = (A * e[1] - C * e[0]) / det,
        cut = Math.min(1, 2 / Math.hypot(dLa, dLo));
      la -= cut * dLa;
      lo -= cut * dLo;
    }
    const f = altitudes(la, lo);
    if (!(Math.hypot(f[0] - hs, f[1] - hm + refraction(la, hm)) < 2e-3))
      throw new Error(`no place for ${hs}, ${hm}, side ${side}`);
    return { la, lo: ((((lo + 180) % 360) + 360) % 360) - 180 };
  };
  const grid = MOON.flatMap((hm) => SUN.map((hs) => ({ hs, hm })));
  const branches = [1, -1].map((side) => grid.map((g) => ({ ...g, ...solve(g.hs, g.hm, side) })));
  const reach = branches.map((r) => Math.max(...r.map((q) => Math.abs(q.la))));
  console.log(
    'instant',
    new Date(ms).toISOString(),
    'greatest latitudes',
    reach.map((v) => v.toFixed(1)).join(' and '),
  );
  return branches[reach[0]! <= reach[1]! ? 0 : 1]!.filter((q) => only === undefined || q.hm === only).map(
    ({ hs, hm, la, lo }): Station => {
      const k = sky(la, lo, ms),
        d = k.moon.direction,
        az = Math.atan2(d[0], d[1]),
        r = k.moon.angularRadius,
        h = Math.asin(d[2]),
        t = table(la);
      const view = { azimuth: az, elevation: hm * DEG, fov: FOV * DEG };
      const at = (dAz: number, trueAltitude: number): [number, number] => {
        const e = t.apparentOf(trueAltitude),
          c = az + dAz / Math.cos(e);
        const v: Vec3 = [Math.sin(c) * Math.cos(e), Math.cos(c) * Math.cos(e), Math.sin(e)];
        return project(v, view, WIDTH, HEIGHT)!.map((x) => Math.round(x * 10) / 10) as [number, number];
      };
      const flat = (v: Vec3) => unit([v[0], v[1], 0]);
      return {
        sun: hs,
        moon: hm,
        utc: new Date(ms).toISOString(),
        latitude: la,
        longitude: lo,
        azimuth: (az / DEG + 360) % 360,
        between: Math.acos(Math.max(-1, Math.min(1, dot(flat(d), flat(scale(k.sun.direction, 1)))))) / DEG,
        phase: k.moon.phaseAngle / DEG,
        distanceKm: k.moon.distanceKm,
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
    },
  );
}

type Colours = Record<Place, { light: number[]; screen: number[] }>;
interface Point extends Station {
  inApp: number[];
  on: Colours;
  off: Colours;
}

async function render(moon: number, half: number) {
  const { default: sharp } = await import('sharp');
  const { benign, launchChrome, startServer } = await import('../../checks/browser.mts');
  const list = (await stations(moon)).filter((_, i) => i % 2 === half);
  if (!list.length) throw new Error('nothing to render');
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
    for (const s of list) {
      const query = `t=${s.utc}&lat=${s.latitude.toFixed(6)}&lon=${s.longitude.toFixed(6)}&h=179&land=field&az=${s.azimuth.toFixed(5)}&el=${s.moon}&fov=${FOV}&labels=0&rate=0`;
      const started = Date.now();
      // A place is part of the page's start: each has its own.
      await page.goto(`${url}?${query}`);
      await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
        timeout: 300_000,
      });
      let inApp: number[] = [];
      const shot = async (chromatic: 0 | 1): Promise<Colours> => {
        await page.evaluate(
          (q) => (window as unknown as { stellune: { show(q: string): Promise<void> } }).stellune.show(q),
          `${query}&chromatic=${chromatic}`,
        );
        await page.waitForTimeout(1200);
        const error = await page.evaluate(() => document.body.dataset.error);
        if (error) errors.push(error);
        const read = await page.evaluate(
          async ({ places, n }) => {
            const { renderer, sky } = (window as any).stellune;
            const light: Record<string, number[]> = {};
            const a = await renderer.readAdaptation();
            for (const [name, [x, y]] of Object.entries(places)) {
              const [front, disc] = await Promise.all([
                renderer.readScene(x - n / 2, y - n / 2, n, n, 'scene'),
                renderer.readScene(x - n / 2, y - n / 2, n, n, 'lunar'),
              ]);
              const size = front.width * front.height,
                mean = [0, 0, 0];
              for (let i = 0; i < size; i++)
                for (let c = 0; c < 3; c++) mean[c]! += (front.data[4 * i + c] / a[13] + disc.data[4 * i + c]) / size;
              light[name] = mean;
            }
            const m = renderer.apparent(sky.moon.direction, true);
            return {
              light,
              size: [renderer.targets.width, renderer.targets.height],
              inApp: [sky.sun.direction[2], m[2]].map((v: number) => (Math.asin(v) * 180) / Math.PI),
            };
          },
          { places: s.places, n: PATCH },
        );
        if (read.size[0] !== WIDTH || read.size[1] !== HEIGHT) throw new Error(`the scene is ${read.size.join(' × ')}`);
        inApp = read.inApp;
        if (Math.abs(inApp[0]! - s.sun) > 0.01 || Math.abs(inApp[1]! - s.moon) > 0.01)
          throw new Error(`the app sees ${inApp.join(', ')}, not ${s.sun}, ${s.moon}`);
        const png = await page.screenshot({ path: `${out}surface/${s.moon}_${s.sun}_${chromatic ? 'on' : 'off'}.png` });
        const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
        const colours = {} as Colours;
        for (const name of PLACES) {
          const [x, y] = s.places[name],
            x0 = Math.floor(x - PATCH / 2),
            y0 = Math.floor(y - PATCH / 2),
            mean = [0, 0, 0];
          for (let j = 0; j < PATCH; j++)
            for (let i = 0; i < PATCH; i++)
              for (let c = 0; c < 3; c++)
                mean[c]! += linear(data[3 * ((y0 + j) * info.width + x0 + i) + c]!) / PATCH ** 2;
          colours[name] = { light: read.light[name]!, screen: mean };
        }
        return colours;
      };
      const on = await shot(1),
        off = await shot(0);
      points.push({ ...s, inApp, on, off });
      console.log(s.moon, s.sun, score(uv(xyz(on.centre.screen))).toFixed(4), `${Date.now() - started} ms`);
    }
  } finally {
    await browser.close();
    await server.close();
  }
  if (errors.length) throw new Error([...new Set(errors)].join('\n'));
  writeFileSync(`${out}surface/${moon}_${half}.json`, JSON.stringify(points, null, 1) + '\n');
}

/** Where a curve is at least `level`, around its largest value. */
function around(x: number[], y: number[], level: number) {
  const top = y.indexOf(Math.max(...y));
  let i = top,
    j = top;
  while (i > 0 && y[i - 1]! >= level) i--;
  while (j < y.length - 1 && y[j + 1]! >= level) j++;
  const cut = (a: number, b: number) => x[a]! + ((level - y[a]!) / (y[b]! - y[a]!)) * (x[b]! - x[a]!);
  return {
    from: i > 0 ? cut(i - 1, i) : x[0]!,
    to: j < y.length - 1 ? cut(j, j + 1) : x[y.length - 1]!,
    open: [i === 0, j === y.length - 1],
  };
}

function analyse() {
  const points = MOON.flatMap((m) =>
    [0, 1].flatMap((h) => JSON.parse(readFileSync(`${out}surface/${m}_${h}.json`, 'utf8')) as Point[]),
  ).sort((a, b) => a.moon - b.moon || a.sun - b.sun);
  if (points.length !== SUN.length * MOON.length) throw new Error(`${points.length} points`);
  const s = (p: Point) => ({
    on: score(uv(xyz(p.on.centre.screen))),
    off: score(uv(xyz(p.off.centre.screen))),
    light: score(uv(p.on.centre.light)),
    glowOn: score(uv(xyz(p.on.glowRight.screen))),
    glowOff: score(uv(xyz(p.off.glowRight.screen))),
  });
  const f = (v: number) => v.toFixed(3).padStart(7);
  const rows = MOON.map((moon) => {
    const line = points.filter((p) => p.moon === moon),
      v = line.map(s),
      on = v.map((q) => q.on),
      max = Math.max(...on),
      top = around(SUN, on, 0.9 * max),
      window = around(SUN, on, 0.5 * max),
      ratio = Math.max(...v.map((q) => q.off)) / max;
    console.log(`\nMoon ${moon}°: Sun | s eye on, eye off, light | glow on, off | light u'v'`);
    line.forEach((p, i) => {
      const q = v[i]!;
      console.log(
        p.sun.toFixed(1).padStart(6),
        '|',
        f(q.on),
        f(q.off),
        f(q.light),
        '|',
        f(q.glowOn),
        f(q.glowOff),
        '|',
        ...uv(p.on.centre.light).map(f),
      );
    });
    const wide = top.to - top.from;
    const row = {
      moon,
      max,
      at: SUN[on.indexOf(max)]!,
      top,
      plateau: wide > 2,
      window,
      eyeOffOverOn: ratio,
      maker: ratio < 0.5 ? 'eye' : ratio > 0.8 ? 'light' : 'both',
    };
    console.log(' ', JSON.stringify(row));
    return row;
  });
  const calendar = (
    JSON.parse(readFileSync(`${out}sweep.json`, 'utf8')) as {
      points: { series: number; month: number; sunAltitude: number; s: { screen: number } }[];
    }
  ).points
    .filter((p) => p.series === -1 && p.month >= 6 && p.month <= 11)
    .map((p) => {
      const line = points.filter((q) => q.moon === 0.25).map((q) => s(q).on),
        j = Math.min(
          SUN.length - 1,
          Math.max(
            1,
            SUN.findIndex((x) => x >= p.sunAltitude),
          ),
        ),
        t = (p.sunAltitude - SUN[j - 1]!) / (SUN[j]! - SUN[j - 1]!);
      const predicted = line[j - 1]! + t * (line[j]! - line[j - 1]!);
      return { month: p.month, sun: p.sunAltitude, seen: p.s.screen, predicted, miss: p.s.screen - predicted };
    });
  console.log('\nThe calendar against the surface at 0.25°');
  for (const c of calendar) console.log(' ', c.month, c.sun.toFixed(1), f(c.seen), f(c.predicted), f(c.miss));
  const worst = Math.max(...calendar.map((c) => Math.abs(c.miss)));
  console.log('worst', worst.toFixed(4), worst <= 0.015 ? 'two altitudes are enough' : 'two altitudes are not enough');
  writeFileSync(
    `${out}surface.json`,
    JSON.stringify({ rows, calendar, points: points.map((p) => ({ ...p, s: s(p) })) }, null, 1) + '\n',
  );
}

const [mode, moon, half] = process.argv.slice(2);
if (mode === 'places') {
  const list = await stations();
  for (const s of list.filter((_, i) => i % 6 === 0))
    console.log(
      s.moon,
      s.sun,
      s.latitude.toFixed(3),
      s.longitude.toFixed(3),
      'between',
      s.between.toFixed(1),
      'phase',
      s.phase.toFixed(2),
      Math.round(s.distanceKm),
      JSON.stringify(s.places.top),
      JSON.stringify(s.places.skyRight),
    );
  console.log(
    list.length,
    'places; phase',
    Math.min(...list.map((s) => s.phase)).toFixed(2),
    '–',
    Math.max(...list.map((s) => s.phase)).toFixed(2),
    'between',
    Math.min(...list.map((s) => s.between)).toFixed(1),
  );
} else if (mode === 'render') await render(Number(moon), Number(half));
else analyse();
