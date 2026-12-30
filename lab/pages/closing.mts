// Complete builds on the same GPU in turn, scene by scene: a page to warm the card up, then rounds of all builds, each
// round beginning with another one, so that a drift of the clock falls on all of them. Frames are submitted back to back,
// as in checks/ab.mts. What a page gives is written at once.
//   node --experimental-transform-types closing.mts <out.json> <name>=<checkout> … --scenes night,north [--rounds 4] [--size 1920x1080] [--bursts 60]
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
const { launchChrome } = await import('file://' + resolve('checks/browser.mts').replaceAll('\\', '/').replace(/^(?=\w:)/, '/'));

const option = (name: string, fallback: string) => {
  const i = process.argv.indexOf('--' + name);
  return i < 0 ? fallback : process.argv[i + 1]!;
};
const out = resolve(process.argv[2]!),
  builds = process.argv.slice(3).filter((a) => /^[\w-]+=/.test(a)).map((a) => a.split('=') as [string, string]),
  [width, height] = option('size', '1920x1080').split('x').map(Number) as [number, number],
  rounds = Number(option('rounds', '4')),
  bursts = Number(option('bursts', '60'));
const SCENES: Record<string, string> = {
  // Barnard 68 stands 2° above the southern horizon.
  night: 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120',
  // The same minute without it: a control.
  north: 't=2026-08-12T21:30:00Z&az=0&el=50&fov=120',
  day: 't=2026-06-21T09:30:00Z&az=180&el=10&fov=70',
  moonlight: 't=2026-08-28T22:00:00Z&az=180&el=30&fov=90',
};
const scenes = option('scenes', 'night').split(',');
const at = (v: readonly number[], q: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(q * v.length))]!;
const middle = (v: readonly number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return (s[s.length >> 1]! + s[(s.length - 1) >> 1]!) / 2;
};

const urls: Record<string, string> = {},
  servers = await Promise.all(
    builds.map(async ([name, dir], i) => {
      const path = resolve(dir).replaceAll('\\', '/'),
        server = await createServer({
          root: path,
          configFile: path + '/vite.config.ts',
          logLevel: 'error',
          cacheDir: path + '/.tmp/vite-closing',
          server: { port: 5700 + i, strictPort: false, watch: null, fs: { strict: false } },
        });
      await server.listen();
      urls[name] = server.resolvedUrls!.local[0]! + 'sky/';
      return server;
    }),
  );
const browser = await launchChrome();
interface Page { scene: string; round: number; name: string; frames: number; passes: Record<string, number[]> }
const pages: Page[] = [];
let adapter = '';
async function time(name: string, scene: string) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.goto(`${urls[name]}?${SCENES[scene]}&rate=0&labels=0&presentation=native`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
  const error = await page.evaluate(() => document.body.dataset.error);
  if (error) throw Error(`${name}: ${error}`);
  const { rows, asked, gpu } = await page.evaluate(
    async ({ width, bursts }: { width: number; bursts: number }) => {
      const { renderer: r, sky, state } = (window as any).stellune;
      const render = r.render.bind(r),
        frame = () => new Promise(requestAnimationFrame);
      r.render = () => {};
      if (!r.enableTimer() || r.view.width !== width) throw Error('Native timestamps required');
      const timer = r.timer,
        kept: any[] = [];
      let n = 0;
      const burst = (keep: boolean) => {
        for (let k = 0; k < 4; k++, n++) {
          const row = timer.beginFrame(n);
          render(sky, { ...state.view, azimuth: state.view.azimuth + 0.002 * n }, state.options, 0, 10 + n / 60, 1);
          if (keep) kept.push(row);
        }
      };
      for (let k = 0; k < Math.ceil((2 * bursts) / 3); k++) {
        burst(false);
        await frame();
      }
      await timer.drain();
      for (let k = 0; k < bursts; k++) {
        burst(true);
        await frame();
        if (k % 2) await timer.drain();
      }
      await timer.drain();
      r.timer = undefined;
      const info = (await (navigator as any).gpu.requestAdapter())?.info;
      return {
        rows: kept.filter((f) => f.status === 'complete').map((f) => ({ ms: f.ms, labels: f.labels, passes: f.passes })),
        asked: kept.length,
        gpu: `${info?.vendor} ${info?.architecture} ${info?.description}`,
      };
    },
    { width, bursts },
  );
  await page.close();
  adapter = gpu;
  if (rows.length < 0.9 * asked) throw Error(`${name}: only ${rows.length} of ${asked} frames were timed`);
  const passes: Record<string, number[]> = { frame: rows.map((f: any) => f.ms) };
  for (const label of new Set<string>(rows.flatMap((f: any) => f.labels)))
    passes[label] = rows.map((f: any) => f.labels.reduce((s: number, l: string, k: number) => s + (l === label ? f.passes[k] : 0), 0));
  return { frames: rows.length, passes };
}
const started = Date.now();
try {
  await time(builds[0]![0], scenes[0]!); // the first page finds the card cold
  for (const scene of scenes)
    for (let round = 0; round < rounds; round++)
      for (let i = 0; i < builds.length; i++) {
        const name = builds[(i + round) % builds.length]![0],
          page = { scene, round, name, ...(await time(name, scene)) };
        pages.push(page);
        const show = (label: string) => `${label} ${at(page.passes[label] ?? [0], 0.5).toFixed(3)}`;
        console.log(scene.padEnd(9), round, name.padEnd(8), ['frame', 'scene', 'points', 'display'].map(show).join('  '));
        writeFileSync(out, JSON.stringify({ width, height, adapter, browser: browser.version(), builds, pages }));
      }
} finally {
  await browser.close();
  await Promise.all(servers.map((s) => s.close()));
}
console.log(`\n${adapter}, Chrome ${browser.version()}, ${width} × ${height}, ${Math.round((Date.now() - started) / 1000)} s`);
const [base, ...others] = builds.map(([n]) => n) as [string, ...string[]];
for (const scene of scenes) {
  const here = pages.filter((p) => p.scene === scene),
    of = (name: string, label: string) => here.filter((p) => p.name === name).sort((a, b) => a.round - b.round).map((p) => at(p.passes[label] ?? [0], 0.5));
  // Against the first build of the same round; beside it, how far that build is from itself between rounds.
  console.log(`\n${scene}: medians of the rounds, ms; in brackets the change in each round\n${'pass'.padEnd(20)}${base.padStart(9)}  own spread` + others.map((n) => n.padStart(12)).join(''));
  for (const label of [...new Set(here.flatMap((p) => Object.keys(p.passes)))].sort((a, b) => middle(of(base, b)) - middle(of(base, a)))) {
    const a = of(base, label);
    if (Math.max(...builds.map(([n]) => middle(of(n, label)))) < 0.02) continue;
    console.log(
      label.padEnd(20) + middle(a).toFixed(3).padStart(9) + `  ${(Math.max(...a) - Math.min(...a)).toFixed(3)}`.padEnd(12) +
        others.map((n) => { const b = of(n, label); return `  ${middle(b).toFixed(3)} (${b.map((v, i) => (v - a[i]! >= 0 ? '+' : '') + (v - a[i]!).toFixed(3)).join(' ')})`; }).join(''),
    );
  }
}
