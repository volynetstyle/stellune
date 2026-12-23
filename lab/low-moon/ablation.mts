// Which step after the light makes July and August differ (ABLATION.md).
//   node --experimental-transform-types lab/low-moon/ablation.mts render <month>    out/ablation/<month>.json
//   node --experimental-transform-types lab/low-moon/ablation.mts analyse           out/ablation.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { linear, score, uv, xyz } from './colour.mts';

const out = fileURLToPath(new URL('./out/', import.meta.url));
mkdirSync(`${out}ablation`, { recursive: true });
const WIDTH = 1852,
  HEIGHT = 852,
  FOV = 1.41,
  PATCH = 15;
// The calendar's own instants, azimuths and places (sweep.mts, series −1).
const EVENTS: Record<string, { utc: string; azimuth: number }> = JSON.parse(
  readFileSync(new URL('./ablation-events.json', import.meta.url), 'utf8'),
);
const CENTRE = [926, 426] as const,
  BESIDE = [433.2, 426] as const;

interface Frame {
  glare: number;
  chromatic: number;
  wait: number;
  adaptation: number[];
  whites: { columns: number; rows: number; cell: number; gains: number[] };
  centre: { scene: number[]; lunar: number[]; screen: number[] };
  beside: { scene: number[]; lunar: number[]; screen: number[] };
}

async function render(month: string) {
  const { default: sharp } = await import('sharp');
  const { benign, launchChrome, startServer } = await import('../../checks/browser.mts');
  const event = EVENTS[month]!;
  const { server, url } = await startServer(5187);
  const browser = await launchChrome();
  const frames: Frame[] = [],
    errors: string[] = [];
  try {
    const page = await browser.newPage({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
    });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
    });
    const query = `t=${event.utc}&land=field&az=${event.azimuth.toFixed(5)}&el=0.25&fov=${FOV}&labels=0&rate=0`;
    await page.addInitScript(() => {
      const native = window.requestAnimationFrame.bind(window);
      let held = false,
        queue: FrameRequestCallback[] = [];
      window.requestAnimationFrame = (f) => (held ? -queue.push(f) : native(f));
      (window as any).hold = (on: boolean) => {
        held = on;
        if (on) return;
        for (const f of queue) native(f);
        queue = [];
      };
    });
    await page.goto(`${url}?${query}`);
    await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
      timeout: 300_000,
    });
    for (const [glare, chromatic, wait] of [
      [1, 1, 1500],
      [1, 0, 1500],
      [0, 1, 1500],
      [0, 0, 1500],
      [1, 1, 40_000],
    ] as const) {
      await page.evaluate(() => (window as any).hold(false));
      await page.evaluate(
        (q) =>
          (
            window as unknown as {
              stellune: { show(q: string): Promise<void> };
            }
          ).stellune.show(q),
        `${query}&glare=${glare}&chromatic=${chromatic}`,
      );
      const error = await page.evaluate(() => document.body.dataset.error);
      if (error) errors.push(error);
      // Frames stop here: the screenshot, the targets, the gains and the state are of one frame.
      await page.waitForTimeout(wait);
      await page.evaluate(() => (window as any).hold(true));
      await page.waitForTimeout(1000);
      const state = () =>
        page.evaluate(async () => Array.from(await (window as any).stellune.renderer.readAdaptation()) as number[]);
      const before = await state();
      const png = await page.screenshot({
        path: `${out}ablation/${month}_glare${glare}_chromatic${chromatic}_${wait}.png`,
      });
      const read = await page.evaluate(
        async ({ places, n }) => {
          const { renderer } = (window as any).stellune;
          const patch = async (x: number, y: number, target: string) => {
            const { width, height, data } = await renderer.readScene(
              Math.floor(x - n / 2),
              Math.floor(y - n / 2),
              n,
              n,
              target,
            );
            const mean = [0, 0, 0, 0];
            for (let i = 0; i < 4 * width * height; i++) mean[i % 4]! += data[i] / (width * height);
            return mean;
          };
          const both = async ([x, y]: readonly [number, number]) => ({
            scene: await patch(x, y, 'scene'),
            lunar: await patch(x, y, 'lunar'),
          });
          const w = await renderer.readWhites();
          return {
            adaptation: Array.from((await renderer.readAdaptation()) as Float32Array),
            whites: { ...w, gains: Array.from(w.gains as Float32Array) },
            centre: await both(places[0]!),
            beside: await both(places[1]!),
            size: [renderer.targets.width, renderer.targets.height],
          };
        },
        { places: [CENTRE, BESIDE] as const, n: PATCH },
      );
      if (read.size[0] !== WIDTH || read.size[1] !== HEIGHT) throw new Error(`the scene is ${read.size.join(' × ')}`);
      const after = await state();
      if (before.some((v, i) => v !== after[i])) throw new Error('a frame was drawn while it was read');
      const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const screen = ([x, y]: readonly [number, number]) => {
        const mean = [0, 0, 0];
        for (let j = 0; j < PATCH; j++)
          for (let i = 0; i < PATCH; i++)
            for (let c = 0; c < 3; c++)
              mean[c]! +=
                linear(data[3 * ((Math.floor(y - PATCH / 2) + j) * info.width + Math.floor(x - PATCH / 2) + i) + c]!) /
                PATCH ** 2;
        return mean;
      };
      const { adaptation, whites } = read;
      frames.push({
        glare,
        chromatic,
        wait,
        adaptation,
        whites,
        centre: { ...read.centre, screen: screen(CENTRE) },
        beside: { ...read.beside, screen: screen(BESIDE) },
      });
      console.log(
        month,
        'glare',
        glare,
        'chromatic',
        chromatic,
        screen(CENTRE)
          .map((v) => v.toFixed(4))
          .join(' '),
      );
    }
  } finally {
    await browser.close();
    await server.close();
  }
  if (errors.length) throw new Error([...new Set(errors)].join('\n'));
  writeFileSync(`${out}ablation/${month}.json`, JSON.stringify(frames, null, 1) + '\n');
}

type V3 = [number, number, number];
const by = (m: number[][], v: number[]) => m.map((r) => r[0]! * v[0]! + r[1]! * v[1]! + r[2]! * v[2]!) as V3;
const CAT = [
  [0.7328, 0.4296, -0.1624],
  [-0.7036, 1.6975, 0.0061],
  [0.003, 0.0136, 0.9834],
];
const BACK = [
  [1.096124, -0.278869, 0.182745],
  [0.454369, 0.473533, 0.072098],
  [-0.009628, -0.005698, 1.015326],
];
const RGB = [
  [3.2409699, -1.5373832, -0.4986108],
  [-0.9692436, 1.8759675, 0.0415551],
  [0.0556301, -0.203977, 1.0569715],
];
const adapt = (v: number[], g: number[]) =>
  by(
    BACK,
    by(CAT, v).map((c, i) => c * g[i]!),
  ).map((c) => Math.max(0, c));

/** gainsAt of display.wgsl, with whitePlane of display.ts. */
function gainsAt({ whites: w, adaptation }: Frame, pixel: readonly number[]): number[] {
  if (!w.columns) return adaptation.slice(28, 31);
  const place = (
    [
      [WIDTH, w.columns],
      [HEIGHT, w.rows],
    ] as const
  ).map(([size, cells], i) => {
    const before = (cells - 1.5) * w.cell,
      slope = 1 / (((cells - 1) * w.cell + size) / 2 - before);
    const p = Math.max(pixel[i]! / w.cell - 0.5, pixel[i]! * slope + cells - 2 - before * slope);
    return Math.min(cells - 1, Math.max(0, p));
  });
  const [x, y] = place as [number, number],
    i = Math.min(w.columns - 2, Math.floor(x)),
    j = Math.min(w.rows - 2, Math.floor(y));
  const at = (a: number, b: number, c: number) => w.gains[4 * (b * w.columns + a) + c]!;
  return [0, 1, 2].map(
    (c) =>
      (1 - (y - j)) * ((1 - (x - i)) * at(i, j, c) + (x - i) * at(i + 1, j, c)) +
      (y - j) * ((1 - (x - i)) * at(i, j + 1, c) + (x - i) * at(i + 1, j + 1, c)),
  );
}

/** `shown` of display.wgsl for photopic vision (mesopic off): linear sRGB. `veil` is the lunar veil's scalar. */
function shown(f: Frame, veil: number, gains: number[], skyExposure: number, moonExposure = f.adaptation[31]!) {
  const a = f.adaptation;
  const sky = f.centre.scene.slice(0, 3).map((v) => v / a[13]!),
    moon = f.centre.lunar.slice(0, 3).map((v, c) => v + a[8 + c]! * a[11]! * veil);
  const s = adapt(sky, gains),
    m = adapt(moon, gains);
  // The tone is that of the luminance before the gains: they leave a chroma for it.
  const e = s.map((v, c) => (v / Math.max(s[1]!, 1e-12)) * sky[1]! * skyExposure + m[c]! * moonExposure);
  const y = e[1]!,
    gain = (1 + y / 144) / (1 + y),
    mapped = y * gain;
  let rgb = by(RGB, e).map((v) => v * gain);
  const before = uv(e);
  const max = Math.max(...rgb);
  if (max > 1) {
    const k = Math.min(1, Math.max(0, (1 - mapped) / Math.max(max - mapped, 1e-6)));
    rgb = rgb.map((v) => mapped + (v - mapped) * k);
  }
  const min = Math.min(...rgb);
  if (min < 0) {
    const k = mapped / Math.max(mapped - min, 1e-6);
    rgb = rgb.map((v) => mapped + (v - mapped) * k);
  }
  return {
    rgb: rgb.map((v) => Math.min(1, Math.max(0, v))),
    before,
    skyShare: (sky[1]! * skyExposure) / y,
  };
}

const encode = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

/** `wait`: 1500 decides (the calendar's own), 40000 shows what the slow adaptation adds. */
function analyse(wait: number) {
  const f = (v: number, n = 4) => v.toFixed(n).padStart(n + 4);
  let worst = 0;
  const months = ['7', '8'].map((month) => {
    const frames = JSON.parse(readFileSync(`${out}ablation/${month}.json`, 'utf8')) as Frame[];
    const states = frames.map((frame) => {
      const gains = frame.chromatic ? gainsAt(frame, CENTRE) : [1, 1, 1],
        seen = frame.centre.screen,
        a = frame.adaptation;
      const Y = (rgb: number[]) => xyz(rgb)[1]!;
      let veil = 0;
      if (frame.glare) {
        let hi = 1e6;
        for (let i = 0; i < 100; i++) {
          const mid = (veil + hi) / 2;
          if (Y(shown(frame, mid, gains, a[0]!).rgb) < Y(seen)) veil = mid;
          else hi = mid;
        }
      }
      const again = shown(frame, veil, gains, a[0]!);
      const miss = Math.max(...again.rgb.map((v, c) => Math.abs(encode(v) - encode(seen[c]!))));
      worst = Math.max(worst, miss);
      console.log(
        `month ${month} glare ${frame.glare} chromatic ${frame.chromatic} after ${frame.wait / 1000} s: miss ${f(miss, 2)}/255 (${again.rgb.map((v, c) => f(encode(v) - encode(seen[c]!), 2)).join('')} of${seen.map((v) => f(encode(v), 1)).join('')}); veil ${veil.toExponential(3)}; exposures ${f(a[0]!)} ${f(a[31]!)}; gains ${gains.map((v) => f(v)).join('')}; sky share ${f(again.skyShare, 3)}`,
      );
      return { frame, gains, veil, miss };
    });
    const app = states.find((s) => s.frame.glare && s.frame.chromatic && s.frame.wait === wait)!,
      a = app.frame.adaptation,
      light = app.frame.centre.scene.map((v, c) => v / a[13]! + app.frame.centre.lunar[c]!);
    // Diagnosis: the law of adaptation[31] without its floor at 50 cd/m².
    const free = Math.min(a[0]!, (1.5 / 3000) * (3000 / app.frame.centre.lunar[1]!) ** 0.75);
    const way = (gains: number[], exposure: number, moon = a[31]!) => {
      const r = shown(app.frame, app.veil, gains, exposure, moon),
        c = xyz(r.rgb),
        at = uv(c);
      return {
        uv: at,
        Y: c[1]!,
        s: score(at),
        beforeGamut: r.before,
        skyShare: r.skyShare,
      };
    };
    return {
      month,
      light: { XYZV: light, uv: uv(light) },
      ways: {
        'as it is': way(app.gains, a[0]!),
        'without G': way([1, 1, 1], a[0]!),
        'without E': way(app.gains, a[31]!),
        'without both': way([1, 1, 1], a[31]!),
        'no floor*': way(app.gains, a[0]!, free),
      },
      misses: states.map((s) => s.miss),
    };
  });
  console.log(
    `\n${wait} ms: worst miss ${worst.toFixed(2)}/255: ${worst <= 1.5 ? 'the gate is passed' : 'the gate FAILS; no ablation'}`,
  );
  const [july, august] = months as [(typeof months)[0], (typeof months)[0]];
  for (const m of months)
    console.log(
      `month ${m.month} light XYZV`,
      m.light.XYZV.map((v) => v.toExponential(3)).join(' '),
      "u'v'",
      ...m.light.uv.map((v) => f(v)),
    );
  const apart = (p: number[], q: number[]) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!);
  const keys = Object.keys(july.ways) as (keyof typeof july.ways)[];
  const whole = apart(july.ways['as it is'].uv, august.ways['as it is'].uv);
  const table = keys.map((k) => {
    const p = july.ways[k],
      q = august.ways[k],
      D = apart(p.uv, q.uv);
    console.log(
      k.padEnd(13),
      'D',
      f(D),
      `removed ${(100 * (1 - D / whole)).toFixed(0)} %`,
      '| s',
      f(p.s),
      f(q.s),
      '| Y',
      f(p.Y),
      f(q.Y),
      "| u'v'",
      ...p.uv.map((v) => f(v, 3)),
      ' ',
      ...q.uv.map((v) => f(v, 3)),
      '| before gamut',
      ...p.beforeGamut.map((v) => f(v, 3)),
      ' ',
      ...q.beforeGamut.map((v) => f(v, 3)),
    );
    return { way: k, D, removed: 1 - D / whole };
  });
  console.log("light's D", f(apart(july.light.uv, august.light.uv)));
  writeFileSync(
    `${out}ablation_${wait}.json`,
    JSON.stringify({ worst, passed: worst <= 1.5, table, months }, null, 1) + '\n',
  );
}

const [mode, month] = process.argv.slice(2);
if (mode === 'render') await render(month!);
else for (const wait of [1500, 40_000]) analyse(wait);
