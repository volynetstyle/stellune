// Several complete builds on the same GPU in turn: a page to warm the card up, then rounds of all builds, each round
// beginning with another one. Frames are submitted back to back, as in ab.mts. What a page gives is written at once.
//   node --experimental-transform-types checks/several.mts <out.json> <name>=<checkout> … [--rounds 3] [--size 1920x1080] [--bursts 60]
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { launchChrome } from './browser.mts';

const option = (name: string, fallback: string) => {
  const i = process.argv.indexOf('--' + name);
  return i < 0 ? fallback : process.argv[i + 1]!;
};
const out = resolve(process.argv[2]!),
  builds = process.argv.slice(3).filter((a) => /^[\w-]+=/.test(a)).map((a) => a.split('=') as [string, string]),
  [width, height] = option('size', '1920x1080').split('x').map(Number) as [number, number],
  rounds = Number(option('rounds', '3')),
  bursts = Number(option('bursts', '60'));
const QUERY = 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120&rate=0&labels=0&presentation=native',
  PAN = 0.002;
const at = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(q * v.length))]!;

const urls: Record<string, string> = {},
  servers = await Promise.all(
    builds.map(async ([name, dir], i) => {
      const path = resolve(dir),
        server = await createServer({
          root: path,
          configFile: path + '/vite.config.ts',
          logLevel: 'error',
          cacheDir: path + '/.tmp/vite-several',
          server: { port: 5700 + i, strictPort: false, watch: null, fs: { strict: false } },
        });
      await server.listen();
      urls[name] = server.resolvedUrls!.local[0]! + 'sky/';
      return server;
    }),
  );
const browser = await launchChrome();
const pages: { round: number; name: string; frames: number; passes: Record<string, number[]> }[] = [];
async function time(name: string) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.goto(`${urls[name]}?${QUERY}`);
  await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 180_000 });
  const error = await page.evaluate(() => document.body.dataset.error);
  if (error) throw Error(`${name}: ${error}`);
  const { rows, asked, land } = await page.evaluate(
    async ({ PAN, width, bursts }) => {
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
          render(sky, { ...state.view, azimuth: state.view.azimuth + PAN * n }, state.options, 0, 10 + n / 60, 1);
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
      return {
        rows: kept.filter((f) => f.status === 'complete').map((f) => ({ ms: f.ms, labels: f.labels, passes: f.passes })),
        asked: kept.length,
        land: r.landscape?.bytes,
      };
    },
    { PAN, width, bursts },
  );
  await page.close();
  if (rows.length < 0.9 * asked) throw Error(`${name}: only ${rows.length} of ${asked} frames were timed`);
  const passes: Record<string, number[]> = { frame: rows.map((f: any) => f.ms) };
  for (const label of new Set<string>(rows.flatMap((f: any) => f.labels)))
    passes[label] = rows.map((f: any) => f.labels.reduce((s: number, l: string, k: number) => s + (l === label ? f.passes[k] : 0), 0));
  return { frames: rows.length, land, passes };
}
try {
  await time(builds[0]![0]); // the first page finds the card cold
  for (let round = 0; round < rounds; round++)
    for (let i = 0; i < builds.length; i++) {
      const name = builds[(i + round) % builds.length]![0],
        page = { round, name, ...(await time(name)) };
      pages.push(page);
      const s = page.passes.scene!;
      console.log(round, name.padEnd(12), `frame ${at(page.passes.frame!, 0.5).toFixed(3)}  scene ${at(s, 0.5).toFixed(3)} (${at(s, 0.1).toFixed(3)} … ${at(s, 0.9).toFixed(3)})  land texture ${page.land} bytes`);
      writeFileSync(out, JSON.stringify({ width, height, browser: browser.version(), query: QUERY, builds, pages }));
    }
} finally {
  await browser.close();
  await Promise.all(servers.map((s) => s.close()));
}
const labels = [...new Set(pages.flatMap((p) => Object.keys(p.passes)))];
console.log('\nmedians of the rounds, ms\n' + 'pass'.padEnd(18) + builds.map(([n]) => n.padStart(12)).join(''));
for (const label of labels)
  console.log(label.padEnd(18) + builds.map(([n]) => at(pages.filter((p) => p.name === n).map((p) => at(p.passes[label] ?? [0], 0.5)), 0.5).toFixed(3).padStart(12)).join(''));
