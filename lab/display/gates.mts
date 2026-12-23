// The gates of CONTRACT.md and the reports before a merge, on two builds: --base=<master> and --next=<the law>.
//   node --experimental-transform-types lab/display/gates.mts --base=../base --next=../next <group>
// Each scene is drawn by both, the same frames with the same steps of time, and read before the canvas. What a pixel's
// light is, and what the law says of it, comes from checks/light-law.ts of the new build.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { linear, score, uv, xyz } from '../low-moon/colour.mts';

const option = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))!.slice(name.length + 3);
const next = resolve(option('next')),
  base = resolve(option('base')),
  group = process.argv.at(-1)!;
const from = (file: string) => import(pathToFileURL(`${next}/checks/${file}`).href);
const { benign, launchChrome } = (await from('browser.mts')) as typeof import('../../checks/browser.mts');
const { Builds } = (await from('measure.mts')) as typeof import('../../checks/measure.mts');
const { grab, prepare, replay } = await from('replay.ts');
const { Law, lum, code } = await from('light-law.ts');
const sharp = (await import(pathToFileURL(`${next}/node_modules/sharp/lib/index.js`).href)).default;
const out = fileURLToPath(new URL('./out/gates/', import.meta.url));
mkdirSync(out, { recursive: true });

interface Scene {
  q: string;
  /** Judged as gate 1. */
  moon?: true;
  size?: [number, number];
  steps?: [number, number];
}
// Named before the run: CONTRACT.md. The rest are the scenes of check:gpu and those of the reports.
const VIOLET = (utc: string, az: number): Scene => ({
  q: `t=${utc}&land=field&az=${az.toFixed(5)}&el=0.25&fov=1.41`,
  size: [1852, 852],
  steps: [15, 0.1],
});
const { default: events } = (await import('../low-moon/ablation-events.json', { with: { type: 'json' } })) as {
  default: Record<string, { utc: string; azimuth: number }>;
};
const AT_EQUATOR = 'lat=0&lon=0&terrain=0&land=field&milkyway=0';
const GROUPS: Record<string, Record<string, Scene>> = {
  fullmoon: { fullmoon: { q: 't=2026-08-28T21:00:00Z&az=150&el=15&fov=70', moon: true } },
  moonzoom: { moonzoom: { q: 't=2026-08-28T22:00:00Z&look=moon&fov=0.8', moon: true } },
  crescent: { crescent: { q: 't=2026-12-12T14:50:00Z&look=moon&fov=3', moon: true } },
  evening: { evening: { q: 't=2026-12-12T14:50:00Z&look=moon&fov=30', moon: true } },
  day: { day: { q: 't=2026-09-04T05:00:00Z&look=moon&fov=30', moon: true } },
  violet7: { violet7: VIOLET(events['7']!.utc, events['7']!.azimuth) },
  violet8: { violet8: VIOLET(events['8']!.utc, events['8']!.azimuth) },
  sky1: {
    noon: { q: 't=2026-06-21T09:30:00Z&az=180&el=25&fov=80' },
    twilight: { q: 't=2026-06-21T19:05:00Z&az=320&el=8&fov=90' },
    ground: { q: 't=2026-06-21T07:00:00Z&az=200&el=-25&fov=60' },
  },
  sky2: {
    moonless: { q: 't=2026-08-12T21:30:00Z&az=180&el=35&fov=100' },
    zenith: { q: 't=2026-08-12T21:30:00Z&az=0&el=89&fov=150&terrain=0' },
    sirius: { q: 't=2026-12-08T23:30:00Z&look=Sirius&fov=30' },
  },
  sun: {
    sunset: { q: 't=2026-06-21T18:20:00Z&az=310&el=3&fov=70' },
    range: { q: 't=2026-06-21T05:30:00Z&look=sun&fov=40' },
    lowsun: { q: 't=2026-06-21T18:00:00Z&look=sun&fov=60' },
  },
  planets1: {
    venus60: { q: `t=2026-12-17T04:30:00Z&look=venus&fov=60&${AT_EQUATOR}` },
    venus: { q: `t=2026-12-17T05:20:00Z&look=venus&fov=0.05&${AT_EQUATOR}` },
    venuscrescent: { q: `t=2026-11-20T04:30:00Z&look=venus&fov=0.05&${AT_EQUATOR}` },
  },
  planets2: {
    jupiter: { q: 't=2026-06-21T19:20:00Z&look=jupiter&fov=0.3' },
    jupiterbig: { q: 't=2026-01-14T21:00:00Z&look=jupiter&fov=0.05' },
    saturn: { q: 't=2026-10-04T22:00:00Z&look=saturn&fov=0.05' },
  },
  // Not named in the contract, for the hold-out: the glow, wide and near.
  glow: {
    glow: { q: 't=2026-08-28T21:00:00Z&look=moon&fov=30' },
    glow8: { q: 't=2026-08-28T21:00:00Z&look=moon&fov=10' },
  },
};
const scenes = GROUPS[group];
if (!scenes) throw new Error(`no group ${group}: ${Object.keys(GROUPS).join(', ')}`);

const luma = (s: ArrayLike<number>, i: number) => 0.2126 * s[3 * i]! + 0.7152 * s[3 * i + 1]! + 0.0722 * s[3 * i + 2]!;
/** Linear luminance on the screen. */
const light = (s: ArrayLike<number>, i: number) =>
  0.2126 * linear(s[3 * i]!) + 0.7152 * linear(s[3 * i + 1]!) + 0.0722 * linear(s[3 * i + 2]!);
const quantile = (v: number[], q: number) => v.sort((a, b) => a - b)[Math.round(q * (v.length - 1))]!;
const round = (_: string, v: unknown) => (typeof v === 'number' ? Number(v.toPrecision(6)) : v);

const builds = new Builds(),
  browser = await launchChrome();
const errors: string[] = [],
  report: Record<string, object> = {};
try {
  for (const [name, { q, moon, size = [1280, 720], steps = [12, 1] }] of Object.entries(scenes)) {
    const shot = async (root: string) => {
      const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
      });
      await prepare(page);
      await page.goto(`${await builds.url(root)}?${q}&labels=0&rate=0`);
      await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
        timeout: 300_000,
      });
      return { page, seen: await grab(page, `${q}&labels=0&rate=0`, ...steps) };
    };
    const then = await shot(base);
    await then.page.close();
    const now = await shot(next);
    const a = then.seen,
      b = now.seen,
      { width, height } = b,
      n = width * height,
      law = new Law(b);
    const magnified = b.uniform[51]! < 1,
      moonlit = b.state[11]! > 0;
    // All the light of each pixel, as the eye's own luminance, in units of M.
    const L = new Float64Array(n);
    let moved = 0;
    for (let i = 0; i < n; i++) {
      const v = law.light(i % width, Math.floor(i / width));
      L[i] = lum(v[1], v[3], law.m) / law.whole;
      const was = a.scene[4 * i + 1]! / a.state[13]! + a.points[4 * i + 1]! / a.state[0]! + a.lunar[4 * i + 1]!,
        is = b.scene[4 * i + 1]! / b.state[13]! + b.points[4 * i + 1]! / b.state[0]! + b.lunar[4 * i + 1]!;
      moved = Math.max(moved, Math.abs(is / Math.max(was, 1e-30) - 1));
    }
    // For law.py, the frozen reference, on the very light of the frame (replay.py): L and V, cd/m².
    if (moon || name.startsWith('violet') || name === 'jupiterbig') {
      const maps = new Float32Array(2 * n);
      for (let i = 0; i < n; i++) {
        const v = law.stray((i % width) + 0.5, Math.floor(i / width) + 0.5);
        maps[i] = L[i]! * law.whole;
        maps[n + i] = lum(v[1], v[3], law.m);
      }
      writeFileSync(`${out}${name}.f32`, new Uint8Array(maps.buffer));
      writeFileSync(
        `${out}${name}-frame.json`,
        JSON.stringify({ width, height, M: law.whole, m: law.m, share: b.uniform[51] }),
      );
      // The canvas against the law in Float64, without its dither of half a code: where the light is past 2M, and a grid.
      let worst = 0,
        at = 0,
        bias = 0,
        count = 0;
      const seen = new Law(b);
      for (let i = 0; i < n; i += L[i]! > 2 ? 3 : 41) {
        const want = seen.shown(i % width, Math.floor(i / width)).map(code);
        for (let c = 0; c < 3; c++) {
          const d = b.shown[3 * i + c]! - want[c];
          bias += d;
          count++;
          if (Math.abs(d) > worst) [worst, at] = [Math.abs(d), i];
        }
      }
      console.log(
        name,
        'off the law in Float64:',
        worst.toFixed(2),
        'codes at most, at',
        at % width,
        Math.floor(at / width),
        'mean',
        (bias / count).toFixed(3),
        'of',
        count,
      );
    }
    const part = (wanted: (i: number) => boolean) => {
      let pixels = 0,
        changed = 0,
        most = 0,
        sum = 0,
        signed = 0,
        at = 0;
      for (let i = 0; i < n; i++) {
        if (!wanted(i)) continue;
        pixels++;
        let d = 0;
        for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(b.shown[3 * i + c]! - a.shown[3 * i + c]!));
        if (d) changed++;
        if (d > most) [most, at] = [d, i];
        sum += d;
        signed += luma(b.shown, i) - luma(a.shown, i);
      }
      return {
        pixels,
        changed,
        most,
        at: [at % width, Math.floor(at / width)],
        meanOfChanged: changed ? sum / changed : 0,
        meanLuma: pixels ? signed / pixels : 0,
      };
    };
    const row: Record<string, unknown> = {
      magnified,
      moonlit,
      M: { was: a.state[1], is: b.state[1], exposure: [a.state[0], b.state[0]] },
      'the light itself, relative change at most': moved,
      'below 2M': part((i) => L[i]! <= 2 * (1 - 1e-5)),
      'above 2M': part((i) => L[i]! > 2 * (1 + 1e-5)),
    };
    if (!magnified && !moonlit)
      row['gate 1d'] = (row['below 2M'] as { changed: number }).changed === 0 ? 'passed' : 'FAILED';
    // Where the change goes: by the light in units of M.
    const bands = [0, 0.5, 1, 2, 3, 4, 8, 16, 64, 1e3, 1e5, Infinity];
    row.bands = bands
      .slice(1)
      .map((to, k) => ({ from: bands[k], to, ...part((i) => L[i]! > bands[k]! && L[i]! <= to) }));
    const Y = (i: number) => b.lunar[4 * i + 1]!;
    if (moon) {
      let peak = 0;
      for (let i = 0; i < n; i++) peak = Math.max(peak, Y(i));
      const lit = [...Array(n).keys()].filter((i) => Y(i) > 0.01 * peak),
        mean = lit.reduce((s, i) => s + Y(i), 0) / lit.length,
        disc = lit.filter((i) => Y(i) > mean / 4);
      const of = (s: Uint8Array) => {
        const values = disc.map((i) => light(s, i));
        const [low, high] = [quantile(values, 0.1), quantile(values, 0.9)];
        return {
          luma: disc.reduce((t, i) => t + luma(s, i), 0) / disc.length,
          contrast: low / high,
          clipped: disc.filter((i) => Math.max(s[3 * i]!, s[3 * i + 1]!, s[3 * i + 2]!) >= 255).length / disc.length,
        };
      };
      const was = of(a.shown),
        is = of(b.shown);
      const verdict = {
        luma: Math.abs(is.luma - was.luma) <= 5,
        contrast: Math.abs(is.contrast / was.contrast - 1) <= 0.05,
        clipped: is.clipped <= was.clipped,
      };
      row['gate 1'] = {
        pixels: disc.length,
        was,
        is,
        'luma, codes': is.luma - was.luma,
        'contrast, relative': is.contrast / was.contrast - 1,
        verdict,
        passed: Object.values(verdict).every(Boolean),
      };
    }
    // Gate 0: any share of the Moon's light in another target.
    if (b.uniform[26]! > 0.5) {
      const plain = await replay(now.page, {});
      const off: Record<string, number> = {};
      for (const share of [0.25, 0.5, 0.75, 1]) {
        const moved: Float32Array = await replay(now.page, { toScene: share });
        off[share] = moved.reduce((m, v, i) => Math.max(m, Math.abs(v - plain[i]!)), 0);
      }
      row['gate 0'] = { codes: off, passed: Object.values(off).every((v) => v <= 0.5) };
      // Gate 3: the full Moon's light times 1 … 1e-5, in a night sky, all else as it is.
      if (['fullmoon', 'glow'].includes(name)) {
        let peak = 0;
        for (let i = 0; i < n; i++) peak = Math.max(peak, Y(i));
        const disc = [...Array(n).keys()].filter((i) => Y(i) > 0.1 * peak);
        // The sky beside it: a ring from 1.5 to 2 radii.
        const cx = disc.reduce((s, i) => s + (i % width), 0) / disc.length,
          cy = disc.reduce((s, i) => s + Math.floor(i / width), 0) / disc.length,
          radius = Math.sqrt(disc.length / Math.PI);
        const ring = [...Array(n).keys()].filter((i) => {
          const r = Math.hypot((i % width) - cx, Math.floor(i / width) - cy) / radius;
          return r > 1.5 && r < 2;
        });
        const mean = (of: number[], f: (i: number) => number) => of.reduce((s, i) => s + f(i), 0) / of.length;
        const rows = [];
        for (let k = 0; k <= 20; k++) {
          const dim = 10 ** (-k / 4),
            shown: Float32Array = await replay(now.page, { dim });
          const dimmed = new Law({
            ...b,
            lunar: b.lunar.map((v: number) => v * dim),
            state: b.state.map((v: number, i: number) => ([8, 9, 10, 48].includes(i) ? v * dim : v)),
          });
          const sent = (i: number) => {
            const v = dimmed.light(i % width, Math.floor(i / width));
            return lum(v[1], v[3], dimmed.m);
          };
          rows.push({
            dim,
            disc: mean(disc, (i) => light(shown, i)),
            sky: mean(ring, (i) => light(shown, i)),
            sent: mean(disc, sent) / mean(ring, sent),
          });
        }
        const falls = rows.every((r, k) => !k || r.disc <= rows[k - 1]!.disc),
          lighter = rows.every((r) => r.sent < 2 || r.disc > r.sky);
        row['gate 3'] = { pixels: [disc.length, ring.length], rows, falls, lighter, passed: falls && lighter };
      }
    }
    if (name.startsWith('violet')) {
      // As lab/low-moon/ablation.mts: patches of 15 × 15 pixels at the disc's centre and beside it.
      const patch = ([x, y]: readonly [number, number], s: Uint8Array) => {
        const mean = [0, 0, 0];
        for (let j = 0; j < 15; j++)
          for (let i = 0; i < 15; i++)
            for (let c = 0; c < 3; c++)
              mean[c]! += linear(s[3 * ((Math.floor(y - 7.5) + j) * width + Math.floor(x - 7.5) + i) + c]!) / 225;
        return mean as [number, number, number];
      };
      const centre = [926, 426] as const,
        beside = [433.2, 426] as const;
      const sends = ([x, y]: readonly [number, number]) => {
        const v = law.light(Math.floor(x), Math.floor(y));
        return lum(v[1], v[3], law.m);
      };
      const of = (s: Uint8Array) => {
        const c = patch(centre, s),
          d = patch(beside, s);
        return { rgb: c, uv: uv(xyz(c)), score: score(uv(xyz(c))), Y: xyz(c)[1], besideRgb: d, besideY: xyz(d)[1] };
      };
      row.violet = { was: of(a.shown), is: of(b.shown), sends: sends(centre), besideSends: sends(beside) };
    }
    if (name.startsWith('glow') || name === 'fullmoon' || name === 'moonzoom') {
      // Rings round the Moon: light sent in M, what the place adapts to, and the codes, before and after.
      const moonDir = [20, 21, 22].map((i) => b.uniform[i]!);
      const rings = new Map<number, { n: number; L: number; A: number; was: number; is: number }>();
      for (let y = 0; y < height; y += 3)
        for (let x = 0; x < width; x += 3) {
          const d = law.direction(x + 0.5, y + 0.5),
            c = d[0]! * moonDir[0]! + d[1]! * moonDir[1]! + d[2]! * moonDir[2]!,
            t = (Math.acos(Math.min(1, c)) * 180) / Math.PI,
            k = Math.round(8 * Math.log2(Math.max(t, 0.02))),
            i = y * width + x;
          const e = rings.get(k) ?? { n: 0, L: 0, A: 0, was: 0, is: 0 };
          e.n++;
          e.L += L[i]!;
          e.A += law.state(x, y).A / law.whole;
          e.was += luma(a.shown, i);
          e.is += luma(b.shown, i);
          rings.set(k, e);
        }
      row.rings = [...rings]
        .sort((p, q) => p[0] - q[0])
        .map(([k, e]) => ({
          degrees: 2 ** (k / 8),
          n: e.n,
          L: e.L / e.n,
          A: e.A / e.n,
          was: e.was / e.n,
          is: e.is / e.n,
        }));
    }
    for (const [which, s] of [
      ['was', a.shown],
      ['is', b.shown],
    ] as const)
      await sharp(Buffer.from(s), { raw: { width, height, channels: 3 } })
        .png()
        .toFile(`${out}${name}-${which}.png`);
    await now.page.close();
    report[name] = row;
    writeFileSync(`${out}${group}.json`, JSON.stringify(report, round, 1) + '\n');
    const { bands: _, rings: __, ...short } = row;
    console.log(name, JSON.stringify(short, round));
  }
} finally {
  await browser.close();
  await builds.close();
}
if (errors.length) throw new Error([...new Set(errors)].slice(0, 8).join('\n'));
