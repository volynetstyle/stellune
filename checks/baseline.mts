// One record of what a build costs and what it shows, to hold a later change against: GPU time of every pass, the main
// thread, calls and bytes per frame, at the size of a monitor and of a phone, then the checks that have numbers of their
// own (allocations, microbenchmarks, reference frames). Nothing else may run on the machine meanwhile.
//   node --experimental-strip-types checks/baseline.mts [--rounds 3] [--only gpu,calls,cpu,alloc,micro,frames]
// A phone's size is that many pixels on this GPU. It is not a phone's time.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { OBSERVABLES } from '../spec/semantics.ts';
import { launchChrome, root } from './browser.mts';
import {
  Builds,
  callsPerFrame,
  countCalls,
  gpuTimes,
  mainThread,
  openScene,
  sizeOf,
  type GpuRun,
  type Motion,
} from './measure.mts';
import { COST_SCENES } from './scenes.mts';

const argument = (name: string, fallback: string) => {
  const i = process.argv.indexOf('--' + name);
  return i < 0 ? fallback : process.argv[i + 1]!;
};
const rounds = Number(argument('rounds', '3')),
  parts = argument('only', 'gpu,calls,cpu,alloc,micro,frames').split(',');
const SIZES = { monitor: '1920x1080', phone: '390x844@3' };
const out = root + 'checks/out/';
mkdirSync(out, { recursive: true });
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1]!;
/** The median of the rounds, the least and the most. */
const spread = (v: number[]) => [median(v), Math.min(...v), Math.max(...v)].map((x) => Number(x.toFixed(4)));

const record: Record<string, unknown> = {
  source: {
    commit: git('log', '-1', '--format=%H', '--', 'src', 'public/data'),
    src: git('rev-parse', 'HEAD:src'),
    changed: git('status', '--porcelain', '--', 'src') !== '',
  },
  machine: { cpu: cpus()[0]!.model, node: process.version, platform: process.platform },
};
const file = out + 'baseline.json';
// The parts of an earlier run on the same sources stand until they are measured again.
if (existsSync(file)) {
  const earlier = JSON.parse(readFileSync(file, 'utf8')) as typeof record;
  if (JSON.stringify(earlier.source) === JSON.stringify(record.source))
    for (const [k, v] of Object.entries(earlier)) record[k] ??= v;
}
const keep = (part: string, value: unknown) => {
  record[part] = value;
  writeFileSync(file, JSON.stringify(record, null, 1));
};
const builds = new Builds(),
  browser = await launchChrome();
try {
  const url = await builds.url(root);
  Object.assign(record.machine as object, { chrome: browser.version() });
  if (parts.includes('gpu')) {
    const jobs = Object.entries(SIZES).flatMap(([size, text]) =>
      Object.entries(COST_SCENES).map(([scene, query]) => ({ size, scene, query, text })),
    );
    const runs = new Map<string, GpuRun[]>();
    for (let round = 0; round < rounds; round++)
      for (const job of round % 2 ? [...jobs].reverse() : jobs) {
        const { page, errors, close } = await openScene(browser, url, job.query + '&rate=0&labels=0', sizeOf(job.text));
        for (const motion of ['still', 'turning', 'relit'] satisfies Motion[]) {
          const key = [job.size, job.scene, motion].join(' / '),
            run = await gpuTimes(page, motion);
          runs.set(key, [...(runs.get(key) ?? []), run]);
          console.log(round, key, run.total.toFixed(2), 'ms', run.timed + '/' + run.frames);
        }
        if (errors.length) throw Error(errors.join('\n'));
        await close();
      }
    keep(
      'gpu',
      Object.fromEntries(
        [...runs].map(([key, r]) => [
          key,
          {
            pixels: [r[0]!.width, r[0]!.height],
            frame: spread(r.map((x) => x.total)),
            passes: Object.fromEntries(
              Object.keys(r[0]!.passes).map((p) => [p, spread(r.map((x) => x.passes[p] ?? 0))]),
            ),
          },
        ]),
      ),
    );
  }
  const LIVE: Record<string, { query: string; pan?: boolean }> = {
    'night paused': { query: COST_SCENES['night-wide']! + '&rate=0' },
    'night running': { query: COST_SCENES['night-wide']! + '&rate=1' },
    'night panning': { query: COST_SCENES['night-wide']! + '&rate=0', pan: true },
    'day running': { query: COST_SCENES['day-landscape']! + '&rate=1' },
    'sunset 3600×': { query: 't=2026-06-21T17:40:00Z&az=310&el=5&fov=70&rate=3600' },
    'eyepiece running': { query: COST_SCENES.eyepiece! + '&rate=1' },
  };
  for (const part of ['calls', 'cpu'] as const)
    if (parts.includes(part)) {
      const results: Record<string, unknown> = {};
      for (const [size, text] of Object.entries(SIZES))
        for (const [name, { query, pan = false }] of Object.entries(LIVE)) {
          const { page, errors, close } = await openScene(
            browser,
            url,
            query,
            sizeOf(text),
            part === 'calls' ? { init: [countCalls] } : {},
          );
          await page.waitForTimeout(2500); // tiles, catalogues, the labels' first reading
          if (part === 'calls' && pan)
            await page.evaluate(() => {
              const { renderer: r, state } = (
                window as unknown as {
                  stellune: { renderer: { view: { pixelAngle: number } }; state: { view: { azimuth: number } } };
                }
              ).stellune;
              const turn = () => {
                state.view.azimuth += 2.37 * r.view.pixelAngle;
                requestAnimationFrame(turn);
              };
              turn();
            });
          results[`${size} / ${name}`] = part === 'calls' ? await callsPerFrame(page) : await mainThread(page, pan);
          console.log(part, size, name);
          if (errors.length) throw Error(errors.join('\n'));
          await close();
        }
      keep(part, results);
    }
} finally {
  await browser.close();
  await builds.close();
}
/** The checks that print their own numbers. */
const run = (name: string, ...args: string[]) => {
  console.log(name);
  const r = spawnSync(
    process.execPath,
    [
      '--experimental-transform-types',
      '--no-warnings',
      '--import=./checks/shader-text.mts',
      root + 'checks/' + name,
      ...args,
    ],
    { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 },
  );
  if (r.status) console.error(r.stderr);
  return { status: r.status, output: r.stdout.trim().split('\n') };
};
if (parts.includes('alloc')) keep('alloc', run('alloc.mts'));
if (parts.includes('micro')) keep('micro', [run('runtime-bench.mts'), run('runtime-bench.mts')]);
if (parts.includes('frames')) {
  if (run('invariants.mts', '--record').status) throw Error('No reference frames');
  const dir = `${out}invariants-v${OBSERVABLES['scene.xyzv'].version}/`;
  const { frames } = JSON.parse(readFileSync(dir + 'frames.json', 'utf8')) as {
    frames: Record<string, { targets: Record<string, { hash: string }>; adaptation: number[] }>;
  };
  keep('frames', {
    views: Object.fromEntries(
      Object.entries(frames).map(([name, f]) => [
        name,
        {
          ...Object.fromEntries(Object.entries(f.targets).map(([t, { hash }]) => [t, hash])),
          exposure: f.adaptation[0],
          adapted: f.adaptation[1],
        },
      ]),
    ),
    catalogue: createHash('sha256')
      .update(readFileSync(dir + 'catalogue.json'))
      .digest('hex'),
  });
}
console.log('wrote', file);
