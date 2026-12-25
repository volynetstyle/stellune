// Complete builds against each other on the same GPU: A, B, A again, repeated. Each stage is a fresh page of that checkout.
// Frames are submitted back to back, so that the GPU keeps its clock: a paused page lets it drop, and a pass then takes
// several times as long as it does under load. Frames of the app's own loop are held back meanwhile.
//   node --experimental-transform-types checks/ab.mts <checkout of A> [--b <checkout of B>] [--triplets 4] [--size 1920x1080] [--scene name]
// A checkout needs node_modules and public/data. Writes checks/out/ab.json.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { FrameTiming } from '../src/render/timer.ts';
import type { Options } from '../src/render/state.ts';
import { launchChrome, root } from './browser.mts';

const argument = (name: string, fallback: string) => {
  const i = process.argv.indexOf('--' + name);
  return i < 0 ? fallback : process.argv[i + 1]!;
};
const roots = { A: process.argv[2]!, B: argument('b', root) };
assert.ok(roots.A && !roots.A.startsWith('--'), 'Pass the checkout to compare with');
const [width, height] = argument('size', '1920x1080').split('x').map(Number) as [number, number];
const triplets = Number(argument('triplets', '4')),
  only = argument('scene', '');
const DRIFT = 0.05;
const night = 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120';
const SCENES: Record<string, { query: string; pan?: number }> = {
  'night paused': { query: night },
  'night panning': { query: night, pan: 0.002 },
  'night without land': { query: night + '&terrain=0', pan: 0.002 },
  'field paused': { query: 't=2026-08-12T21:30:00Z&az=180&el=50&fov=10' },
  'Venus 0.2°': { query: 't=2026-11-20T04:30:00Z&lat=0&lon=0&look=venus&fov=0.2&eye=0&terrain=0' },
  'Jupiter 0.05°': { query: 't=2026-01-14T23:00:00Z&lat=-17&lon=0&look=jupiter&fov=0.05&eye=0&terrain=0' },
  'Jupiter zoom': { query: 't=2026-01-14T23:00:00Z&lat=-17&lon=0&look=jupiter&fov=0.05&eye=0&terrain=0', pan: 1e-8 },
  'day landscape': { query: 't=2026-06-21T09:30:00Z&az=180&el=10&fov=70', pan: 1e-8 },
  // The lunar disc with and without the Earth's shadow on it (scene.wgsl eclipseShadow): the partial phase of
  // 2025 Mar 14 from below the Moon, and the full Moon of the invariant frames. A pan of 1e-8 draws the scene anew.
  'Moon eclipsed 0.6°': { query: 't=2025-03-14T05:45:00Z&lat=3&lon=-85&look=moon&fov=0.6&eye=0&terrain=0', pan: 1e-8 },
  'Moon full 0.6°': { query: 't=2026-08-28T22:00:00Z&look=moon&fov=0.6&eye=0&terrain=0', pan: 1e-8 },
};
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return (s[s.length >> 1]! + s[(s.length - 1) >> 1]!) / 2;
};
const browser = await launchChrome();
const servers = [];
const report: object[] = [];
try {
  const urls: Record<string, string> = {};
  for (const [name, dir] of Object.entries(roots)) {
    const path = resolve(dir),
      server = await createServer({
        root: path,
        configFile: path + '/vite.config.ts',
        logLevel: 'error',
        cacheDir: path + '/.tmp/vite-ab-' + name,
        server: { port: 5220 + servers.length, strictPort: false, fs: { strict: false } },
      });
    await server.listen();
    servers.push(server);
    urls[name] = server.resolvedUrls!.local[0]! + 'sky/';
  }
  for (const [scene, { query, pan = 0 }] of Object.entries(SCENES)) {
    if (!only.split(',').some((name) => scene.includes(name))) continue;
    const runs = [];
    const chain: any[] = [];
    {
      for (const stage of ['A', ...Array.from({ length: 2 * triplets + 1 }, (_, i) => (i % 2 ? 'B' : 'A'))]) {
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
        await page.goto(`${urls[stage]}?${query}&rate=0&labels=0&presentation=native`);
        await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
          timeout: 180_000,
        });
        assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
        const result = await page.evaluate(
          async ({ pan, width }) => {
            const {
              renderer: r,
              sky,
              state,
            } = (
              window as unknown as {
                stellune: { renderer: RenderState & Inspected; sky: Sky; state: { view: View; options: Options } };
              }
            ).stellune;
            const render = r.render.bind(r),
              frame = () => new Promise(requestAnimationFrame);
            r.render = () => {};
            if (!r.enableTimer() || r.view.width !== width) throw Error('Native timestamps required');
            const timer = r.timer!,
              frames: FrameTiming[] = [],
              cpu: number[] = [];
            let n = 0;
            const burst = (count: number, keep: boolean) => {
              for (let k = 0; k < count; k++, n++) {
                const row = timer.beginFrame(n),
                  start = performance.now();
                render(
                  sky,
                  { ...state.view, azimuth: state.view.azimuth + pan * n, fov: state.view.fov },
                  state.options,
                  0,
                  10 + n / 60,
                  1,
                );
                if (keep) {
                  cpu.push(performance.now() - start);
                  frames.push(row);
                }
              }
            };
            for (let k = 0; k < 3; k++) {
              burst(4, false);
              await frame();
            }
            await timer.drain();
            for (let k = 0; k < 8; k++) {
              burst(4, true);
              await frame();
              if (k % 2) await timer.drain();
            }
            await timer.drain();
            r.timer = undefined;
            return { frames, cpu };
          },
          { pan, width },
        );
        await page.close();
        const done = result.frames.filter((f) => f.status === 'complete');
        assert.ok(
          done.length >= 0.9 * result.frames.length,
          `Only ${done.length} of ${result.frames.length} frames were timed`,
        );
        const pass = (...labels: string[]) =>
          median(done.map((f) => f.labels.reduce((s, l, k) => s + (labels.includes(l) ? f.passes![k]! : 0), 0)));
        const labels: Record<string, number> = {};
        for (const l of new Set(done.flatMap((f) => f.labels))) labels[l] = pass(l);
        chain.push({
          stage,
          labels,
          frame: median(done.map((f) => f.ms!)),
          cull: pass('cull stars', 'modulate stars'),
          points: pass('points'),
          scene: pass('scene'),
          cpu: median(result.cpu),
          count: done.length,
        });
      }
    }
    chain.shift();
    for (let i = 0; i < triplets; i++) {
      const stages = chain.slice(2 * i, 2 * i + 3);
      const [a, b, c] = stages as [any, any, any];
      const change = (key: 'frame' | 'cull' | 'points' | 'scene' | 'cpu') => (2 * b[key]) / (a[key] + c[key]) - 1;
      const drift = Math.abs(c.frame / a.frame - 1);
      runs.push({
        stages,
        drift,
        accepted: drift <= DRIFT,
        change: {
          frame: change('frame'),
          cull: change('cull'),
          points: change('points'),
          scene: change('scene'),
          cpu: change('cpu'),
        },
      });
    }
    const kept = runs.filter((r) => r.accepted),
      used = kept.length ? kept : runs;
    const value = (key: 'frame' | 'cull' | 'points' | 'scene' | 'cpu', b: boolean) =>
      median(used.flatMap((r) => r.stages.filter((s) => (s.stage === 'B') === b).map((s) => s[key])));
    const show = (key: 'frame' | 'cull' | 'points' | 'scene' | 'cpu') =>
      `${value(key, false).toFixed(3)} → ${value(key, true).toFixed(3)}`;
    const changes = used.map((r) => r.change.frame).sort((x, y) => x - y);
    console.log(
      `${scene.padEnd(15)} frame ${show('frame')} ms  cull ${show('cull')}  points ${show('points')}  scene ${show('scene')}  CPU ${show('cpu')}  frame change ${changes.map((v) => (100 * v).toFixed(0) + '%').join(' ')}  drift ${runs.map((r) => (100 * r.drift).toFixed(0) + '%').join(' ')}${kept.length < 3 ? '  INCONCLUSIVE' : ''}`,
    );
    const of = (s: string, l: string) => median(chain.filter((x) => x.stage === s).map((x) => x.labels[l] ?? 0));
    for (const l of new Set(chain.flatMap((x) => Object.keys(x.labels)))) console.log(`  ${l.padEnd(24)} ${of('A', l).toFixed(3)} → ${of('B', l).toFixed(3)}`);
    console.log('  A, B, A …  ' + chain.map((x) => x.frame.toFixed(2)).join(' '));
    report.push({ scene, query, pan, runs, accepted: kept.length });
  }
} finally {
  await browser.close();
  for (const server of servers) await server.close();
}
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(
  root + 'checks/out/ab2.json',
  JSON.stringify({ width, height, roots, browser: browser.version(), report }, null, 1),
);
