// A build against another, for checks/perf-report.mts: the old one, this one, and the old one again, so that every run
// also says how much a number moves by itself (compare.ts).
//   node --experimental-strip-types checks/perf.mts <part> --base=../base [--run=1] [--shard=1/2]
//   frame may be followed by words of the scenes that are wanted alone
// frame    the main thread's time and the JS heap's garbage of a frame, by scene, with an object chosen, with the settings
//          open; and what a second of the clock costs the panels. Nothing is sent to the GPU.
// memory   what the page holds at rest, and what it holds more after each session with the panels and each journey
// start    scripts, styles and pages as they are shipped (both need their dist/), and the microbenchmarks
// gpu      calls, bytes and memory of WebGPU (envelope.mts)
// The base needs node_modules. Writes checks/out/perf-<part>-<run>.json.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { CDPSession, Page } from 'playwright-core';
import { launchChrome, root } from './browser.mts';
import { median, type Measured } from './compare.ts';
import { allocations, Builds, countCalls, openScene, pace, pacedScene, type Paced } from './measure.mts';
import { growth, held, journey, JOURNEYS, session, SESSIONS, UNITS, type Held } from './memory.mts';
import { named, shard } from './shard.ts';

const option = (name: string, fallback?: string) => {
  const value = process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
  if (value === undefined) throw new Error(`--${name}= is missing`);
  return value;
};
const base = resolve(option('base')),
  run = option('run', '1'),
  part = named[0]!;
/** In the order in which they are measured. */
const STAGES = { old: base, now: resolve(root), again: base };
type Stage = keyof typeof STAGES;
const stages = Object.keys(STAGES) as Stage[];
type Three = Record<Stage, number>;
const each = async <T,>(of: (stage: Stage) => Promise<T>) => {
  const all = {} as Record<Stage, T>;
  for (const stage of stages) all[stage] = await of(stage);
  return all;
};
const measured: Measured[] = [];
const say = (name: string, unit: string, { old, now, again }: Three, more: Partial<Measured> = {}) => {
  measured.push({ name, unit, old, now, again, ...more });
  console.log(`${name}: ${[old, now, again].map((v) => Number(v.toPrecision(5))).join(' → ')} ${unit}`);
};
const SIZE = { width: 1280, height: 720, ratio: 1 };
const night = 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120',
  day = 't=2026-03-10T13:30:00Z&az=100&el=30&fov=60';

// ---------------------------------------------------------------- the frame
interface Case {
  query: string;
  pan?: boolean;
  /** Chosen by its name in the search, and whether what is said of it is opened, once its sky is known. */
  object?: string;
  words?: boolean;
  settings?: boolean;
}
const CASES: Record<string, Case> = {
  'night, clock stopped': { query: night + '&rate=0' },
  'day, a minute a second': { query: 't=2026-06-21T09:30:00Z&az=180&el=25&fov=80&rate=60' },
  'night, clock running': { query: night + '&rate=1' },
  'sunset, an hour a second': { query: 't=2026-06-21T17:40:00Z&az=310&el=5&fov=70&rate=3600' },
  'night, turning': { query: 't=2026-08-12T21:30:00Z&az=180&el=30&fov=60&rate=0', pan: true },
  'the Moon chosen, clock stopped': { query: night + '&rate=0', object: 'Moon' },
  'settings open, a minute a second': { query: night + '&rate=60', settings: true },
  'the Moon chosen, clock running': { query: night + '&rate=1', object: 'Moon' },
  // The light of the day hides it: the card knows when to look again.
  'Jupiter by day, clock running': { query: day + '&rate=1', object: 'Jupiter' },
  'Jupiter by day, its words open, a minute a second back': {
    query: day + '&rate=-60',
    object: 'Jupiter',
    words: true,
  },
};
const FRAMES = 240,
  /** Windows of the heap, in which V8 settles as well, and the last ones that count; then those that are timed. */
  SETTLING = 9,
  LAST = 4,
  TIMED = 9;

/** The state of the panels that a case asks for, whatever it was. */
const arrange = (page: Page, { object, words = false, settings = false }: Case) =>
  page.evaluate(
    async ({ object, words, settings }) => {
      const { run } = window as unknown as Paced;
      const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;
      if (!$('#target').hidden) $('#target > button').click();
      if ($('#settings').hidden === settings) $('#collapse').click();
      if (!object) return;
      const input = $('dialog input') as HTMLInputElement;
      $('#search').click();
      input.value = object;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await run(4);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      const until = performance.now() + 30_000;
      while ($('#target').hidden || $('#target h2').textContent !== object) {
        if (performance.now() > until) throw new Error('Not found: ' + object);
        await run(1);
        await new Promise((done) => setTimeout(done, 20));
      }
      if (!words) return;
      while (!$('#target .verdict span').textContent!.trim()) {
        if (performance.now() > until) throw new Error('Nothing is said of ' + object);
        await run(1);
        await new Promise((done) => setTimeout(done, 20));
      }
      $('#target .verdict button').click();
    },
    { object, words, settings },
  );

async function frame() {
  const open = await each(async (stage) => {
    const { page } = await openScene(browser, await builds.url(STAGES[stage]), night + '&rate=0', SIZE, {
      init: [pace],
      draw: false,
    });
    const cdp = await page.context().newCDPSession(page);
    // The search index is made when idle.
    await page.waitForTimeout(3000);
    await page.evaluate(() => globalThis.releaseTables?.());
    await cdp.send('HeapProfiler.enable');
    // From here on it draws only when it is told to, and so leaves the machine to the page that is measured.
    await page.evaluate(() => (window as unknown as Paced).run(1));
    return { page, cdp };
  });
  const only = named.slice(1);
  for (const [name, what] of shard(
    Object.entries(CASES).filter(([name]) => !only.length || only.some((word) => name.includes(word))),
  )) {
    for (const stage of stages) {
      const { page } = open[stage];
      await pacedScene(page, what.query, what.pan);
      await arrange(page, what);
    }
    const heap: Record<Stage, number[]> = { old: [], now: [], again: [] },
      time: Record<Stage, number[]> = { old: [], now: [], again: [] };
    for (let i = 0; i < SETTLING; i++)
      for (const stage of stages) {
        const { page, cdp } = open[stage];
        heap[stage].push((await allocations(page, cdp, FRAMES)).perFrame);
      }
    // There and back, so that a machine that slows down does so for all alike.
    for (let i = 0; i < TIMED; i++)
      for (const stage of i % 2 ? [...stages].reverse() : stages)
        time[stage].push(
          await open[stage].page.evaluate(async (frames) => {
            const w = window as unknown as Paced;
            w.spent = 0;
            w.timed = true;
            await w.run(frames);
            w.timed = false;
            return w.spent / frames;
          }, FRAMES),
        );
    const of = (from: Record<Stage, number[]>, take = (v: number[]) => v) =>
      Object.fromEntries(stages.map((s) => [s, median(take(from[s]))])) as Three;
    say(`main thread · ${name}`, 'ms', of(time), { least: 0.02 });
    // Of a few hundred bytes the sampler sees one more or less.
    say(
      `garbage · ${name}`,
      'B',
      of(heap, (v) => v.slice(-LAST)),
      { least: 64 },
    );
  }
  // The panels alone. The app draws nothing meanwhile.
  if (!only.length && !process.argv.some((a) => a.startsWith('--shard=') && !a.startsWith('--shard=1/')))
    for (const settings of [false, true]) {
      for (const stage of stages) {
        await pacedScene(open[stage].page, night + '&rate=0');
        await arrange(open[stage].page, { query: '', settings });
      }
      const spent: Record<Stage, number[]> = { old: [], now: [], again: [] };
      for (let i = 0; i < 12; i++)
        for (const stage of i % 2 ? [...stages].reverse() : stages)
          spent[stage].push(
            await open[stage].page.evaluate(async () => {
              const path = '/src/app/state/settings.ts',
                { jumpTime, state } = (await import(path)) as typeof import('../src/app/state/settings.ts'),
                start = performance.now(),
                steps = 1000;
              for (let k = 0; k < steps; k++) jumpTime(state.utcMs + 1000);
              return ((performance.now() - start) / steps) * 1000;
            }),
          );
      say(
        `a second for the panels · settings ${settings ? 'open' : 'closed'}`,
        'µs',
        Object.fromEntries(stages.map((s) => [s, median(spent[s].slice(3))])) as Three,
        { least: 0.5 },
      );
    }
}

// ---------------------------------------------------------------- memory
const NAMES: Record<keyof Held, string> = {
  heap: 'JS objects',
  engine: "V8's code and its own",
  browser: "the browser's heap for the page",
  buffers: 'array buffers',
  nodes: 'DOM nodes',
  listeners: 'listeners',
  gpu: 'GPU memory',
};
const EXACT: (keyof Held)[] = ['gpu', 'nodes', 'listeners'];
async function memory() {
  // The first page of a browser and of a server takes twice the time of the others.
  for (const stage of ['old', 'now'] as const) {
    const { close } = await openScene(browser, await builds.url(STAGES[stage]), night + '&rate=0', SIZE, {
      init: [countCalls],
      draw: false,
    });
    await close();
  }
  const seen = await each(async (stage) => {
    let cdp!: CDPSession;
    const { page, close } = await openScene(browser, await builds.url(STAGES[stage]), night + '&rate=0', SIZE, {
      init: [countCalls],
      draw: false,
      prepare: async (page) => {
        cdp = await page.context().newCDPSession(page);
        await cdp.send('Performance.enable');
      },
    });
    const { metrics } = await cdp.send('Performance.getMetrics'),
      script = metrics.find((m) => m.name === 'ScriptDuration')!.value * 1000;
    await page.waitForTimeout(3000);
    await page.evaluate(() => globalThis.releaseTables?.());
    const rest = await held(page, cdp),
      { left: sessions } = await growth(page, cdp, session, SESSIONS),
      { left: journeys } = await growth(page, cdp, journey, JOURNEYS);
    await close();
    return { script, rest, sessions, journeys };
  });
  const of = (value: (s: (typeof seen)[Stage]) => number) =>
    Object.fromEntries(stages.map((s) => [s, value(seen[s])])) as Three;
  say(
    'scripts until the sky is ready',
    'ms',
    of((s) => s.script),
  );
  for (const key of Object.keys(NAMES) as (keyof Held)[])
    say(
      `held at rest · ${NAMES[key]}`,
      UNITS[key],
      of((s) => s.rest[key]),
      { exact: EXACT.includes(key) },
    );
  for (const [name, when] of [
    ['left by a session', 'sessions'],
    ['left by a journey', 'journeys'],
  ] as const)
    // What V8 compiles meanwhile is not left by them.
    for (const key of (Object.keys(NAMES) as (keyof Held)[]).filter((key) => key !== 'engine'))
      say(
        `${name} · ${NAMES[key]}`,
        UNITS[key],
        of((s) => s[when][key]),
        {
          exact: EXACT.includes(key),
          least: key === 'browser' ? 32768 : 512,
        },
      );
}

// ---------------------------------------------------------------- what is shipped, and functions by themselves
/** Bytes and compressed bytes by kind and, of the scripts, by chunk without its hash. */
function shipped(build: string) {
  const sizes = new Map<string, [number, number]>();
  const add = (name: string, bytes: Buffer) => {
    const [raw, zipped] = sizes.get(name) ?? [0, 0];
    sizes.set(name, [raw + bytes.length, zipped + gzipSync(bytes, { level: 9 }).length]);
  };
  const dist = join(build, 'dist');
  for (const file of readdirSync(join(dist, 'assets'))) {
    const kind = /\.(js|css)$/.exec(file)?.[1];
    if (!kind) continue;
    const bytes = readFileSync(join(dist, 'assets', file));
    add(kind === 'js' ? 'all scripts' : 'styles', bytes);
    if (kind === 'js') add('script ' + file.replace(/-[\w-]{8}\.js$/, ''), bytes);
  }
  for (const page of ['index.html', 'sky/index.html']) add('page ' + page, readFileSync(join(dist, page)));
  return sizes;
}
function start() {
  const old = shipped(STAGES.old),
    now = shipped(STAGES.now);
  for (const name of new Set([...now.keys(), ...old.keys()]))
    ['', ', gzip'].forEach((way, i) => {
      const before = old.get(name)?.[i] ?? 0;
      say(
        `shipped · ${name}${way}`,
        'B',
        { old: before, now: now.get(name)?.[i] ?? 0, again: before },
        { exact: true },
      );
    });
  const times = {} as Record<Stage, Map<string, number>>;
  for (const stage of stages) {
    const r = spawnSync(
      process.execPath,
      ['--experimental-transform-types', '--no-warnings', 'checks/runtime-bench.mts'],
      { cwd: STAGES[stage], encoding: 'utf8' },
    );
    if (r.status) throw new Error(r.stderr);
    times[stage] = new Map(
      [...r.stdout.matchAll(/^(.*) µs median ([\d.]+) /gm)].map(([, name, time]) => [name!, Number(time)]),
    );
  }
  for (const name of times.now.keys())
    if (times.old.has(name))
      say(`function · ${name}`, 'µs', Object.fromEntries(stages.map((s) => [s, times[s].get(name)!])) as Three);
}

// ---------------------------------------------------------------- WebGPU
function gpu() {
  const of = (build: string) => {
    const r = spawnSync(
      process.execPath,
      ['--experimental-strip-types', '--no-warnings', root + 'checks/envelope.mts', '--build=' + build],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'inherit', 'pipe'] },
    );
    if (r.status) throw new Error(r.stderr);
    const commit = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: build, encoding: 'utf8' }).trim();
    return JSON.parse(readFileSync(`${root}checks/out/envelope-${commit}.json`, 'utf8')) as Record<
      string,
      Record<string, number>
    >;
  };
  const old = of(STAGES.old),
    now = of(STAGES.now);
  for (const [where, numbers] of Object.entries(now))
    for (const [what, value] of Object.entries(numbers)) {
      const before = old[where]?.[what];
      if (before === undefined) continue;
      say(
        `WebGPU · ${where} · ${what}`,
        /bytes/.test(what) ? 'B' : '',
        { old: before, now: value, again: before },
        { exact: true },
      );
    }
}

const builds = new Builds(),
  browser = part === 'frame' || part === 'memory' ? await launchChrome() : (undefined as never);
try {
  if (part === 'frame') await frame();
  else if (part === 'memory') await memory();
  else if (part === 'start') start();
  else if (part === 'gpu') gpu();
  else throw new Error('No such part: ' + part);
} finally {
  await (browser as typeof browser | undefined)?.close();
  await builds.close();
}
const commit = (cwd: string) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(
  `${root}checks/out/perf-${part}-${run.replace(/\W+/g, '-')}.json`,
  JSON.stringify(
    { part, run, old: commit(base), now: commit(root), machine: cpus()[0]?.model ?? '', measured },
    null,
    1,
  ),
);
