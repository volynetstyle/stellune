// The way to the first picture: the built app opened by a browser that has never seen it, one build against another.
//   node --experimental-strip-types checks/start.mts [--base=../base] [--rounds=3] [--only=night] [--network=phone] [--tables=none]
//        [--visit=again]
// Every opening is a new browser with an empty cache, so the programs of the GPU are compiled as on a first visit. The
// builds take turns, and in every other round in reversed order. Both need their dist/.
// --network=phone  60 ms to the server and back, 12 Mbit/s (Chrome holds back each request by itself, not a connection)
// --tables=none    the tables of the place cost the GPU nothing: what is left is the order of the start. On a software
//                  GPU they are tens of seconds, which a real one does in a fifth of one.
// --visit=again    not the first visit: the profile has been here before, long enough for the service worker, the data and
//                  the light of the place to be kept. The browser itself is started anew each time.
// Times are in ms since the navigation began. Writes checks/out/start-<name>.json.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium } from 'playwright-core';
import { chromeOptions, launchChrome, root } from './browser.mts';

const option = (name: string, fallback = '') =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const base = option('base'),
  rounds = Number(option('rounds', '3')),
  phone = option('network') === 'phone',
  free = option('tables') === 'none',
  again = option('visit') === 'again';
const SCENES: Record<string, string> = {
  day: 't=2026-06-21T09:30:00Z&az=180&el=10&fov=70&rate=0',
  night: 't=2026-08-12T21:30:00Z&az=180&el=50&fov=100&rate=0',
  // A magnified view reads the picture by the meter from its first frame.
  moon: 't=2026-08-28T22:00:00Z&look=moon&fov=0.6&rate=0',
};
const builds: Record<string, string> = { ...(base ? { before: resolve(base) } : {}), now: resolve(root) };

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};
/** dist/ as a static host gives it: text in gzip. */
async function serve(build: string) {
  const dist = join(build, 'dist'),
    kept = new Map<string, Buffer>();
  const server = createServer((request, response) => {
    let file = resolve(join(dist, decodeURIComponent(new URL(request.url!, 'http://localhost').pathname)));
    if (file !== dist && !file.startsWith(dist + sep)) return void response.writeHead(403).end();
    try {
      if (statSync(file).isDirectory()) file = join(file, 'index.html');
      const type = TYPES[extname(file)] ?? 'application/octet-stream',
        text = /text|json|svg/.test(type);
      let body = kept.get(file);
      if (!body) kept.set(file, (body = text ? gzipSync(readFileSync(file)) : readFileSync(file)));
      response.writeHead(200, { 'Content-Type': type, ...(text ? { 'Content-Encoding': 'gzip' } : {}) }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` };
}

interface Seen {
  /** When something was asked for, and when it was there. */
  spans: { name: string; from: number; to?: number }[];
  /** The first frame: given to the GPU, and finished by it. */
  given?: number;
  first?: number;
  ready?: number;
}
/** Runs in the page before its own scripts. */
function watch(free: boolean) {
  const seen: Seen = { spans: [] };
  Object.assign(window, { seen });
  if (!('GPUDevice' in window)) return;
  const span = <T,>(name: string, work: Promise<T>) => {
    const own: Seen['spans'][number] = { name, from: performance.now() };
    seen.spans.push(own);
    const end = () => void (own.to = performance.now());
    work.then(end, end);
    return work;
  };
  const around = <T extends object, K extends keyof T>(proto: T, name: K, label: (argument: never) => string) => {
    const native = proto[name] as (...a: unknown[]) => Promise<unknown>;
    proto[name] = function (this: T, ...given: unknown[]) {
      return span(label(given[0] as never), native.apply(this, given));
    } as T[K];
  };
  around(GPU.prototype, 'requestAdapter', () => 'adapter');
  around(GPUAdapter.prototype, 'requestDevice', () => 'device');
  for (const kind of ['createComputePipelineAsync', 'createRenderPipelineAsync'] as const)
    around(GPUDevice.prototype, kind, ({ label }: GPUObjectDescriptorBase) => 'program: ' + label);
  const { finish, beginComputePass } = GPUCommandEncoder.prototype,
    { submit } = GPUQueue.prototype,
    { dispatchWorkgroups } = GPUComputePassEncoder.prototype,
    labels = new WeakMap<object, string>(),
    tables = new WeakSet<object>();
  GPUCommandEncoder.prototype.beginComputePass = function (d) {
    const pass = beginComputePass.call(this, d);
    if (this.label.startsWith('atmosphere lookups')) tables.add(pass);
    return pass;
  };
  if (free)
    GPUComputePassEncoder.prototype.dispatchWorkgroups = function (...n) {
      if (!tables.has(this)) dispatchWorkgroups.apply(this, n);
    };
  GPUCommandEncoder.prototype.finish = function (d) {
    const commands = finish.call(this, d);
    labels.set(commands, this.label);
    return commands;
  };
  GPUQueue.prototype.submit = function (list) {
    const all = [...list],
      label = all[0] && labels.get(all[0]);
    submit.call(this, all);
    if (label?.startsWith('atmosphere lookups')) void span(label, this.onSubmittedWorkDone());
    if (label !== 'frame' || seen.given !== undefined) return;
    seen.given = performance.now();
    void this.onSubmittedWorkDone().then(() => (seen.first = performance.now()));
  };
}

const SCREEN = { viewport: { width: 640, height: 400 }, deviceScaleFactor: 1 };
/** A visit that leaves in the profile what a visitor's own would: see src/pwa/client.ts and src/app/runtime/keptAir.ts for
 *  what they wait for. */
async function visit(url: string, query: string, profile: string) {
  const context = await chromium.launchPersistentContext(profile, { ...chromeOptions(), ...SCREEN });
  try {
    await context.addInitScript(watch, free);
    const page = await context.newPage();
    await page.goto(`${url}sky/?${query}`);
    await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 240_000 });
    await page.evaluate(async () => void (await navigator.serviceWorker.ready));
    await page.waitForTimeout(12_000);
  } finally {
    await context.close();
  }
}
async function open(url: string, query: string, profile?: string) {
  const browser = profile
    ? await chromium.launchPersistentContext(profile, { ...chromeOptions(), ...SCREEN })
    : await launchChrome({ kept: false });
  try {
    const context = 'newContext' in browser ? await browser.newContext(SCREEN) : browser;
    await context.addInitScript(watch, free);
    const page = await context.newPage(),
      errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    if (phone) {
      const session = await context.newCDPSession(page);
      await session.send('Network.enable');
      await session.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: 60,
        downloadThroughput: 12e6 / 8,
        uploadThroughput: 4e6 / 8,
      });
    }
    await page.goto(`${url}sky/?${query}`, { waitUntil: 'commit' });
    await page.waitForFunction(
      () => (window as unknown as { seen: Seen }).seen.first ?? document.body?.dataset.error,
      null,
      { timeout: 240_000, polling: 50 },
    );
    const seen = await page.evaluate(() => {
      const { seen } = window as unknown as { seen: Seen },
        files = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      const name = (url: string) =>
        new URL(url).pathname
          .split('/')
          .at(-1)!
          .replace(/-[\w-]{8}\./, '.');
      return {
        ...seen,
        error: document.body.dataset.error,
        files: files.map((f) => ({
          name: name(f.name),
          from: f.startTime,
          to: f.responseEnd,
          bytes: f.encodedBodySize,
        })),
      };
    });
    if (seen.error || errors.length) throw new Error([seen.error, ...errors].filter(Boolean).join('\n'));
    return seen;
  } finally {
    await browser.close();
  }
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? (s[s.length >> 1]! + s[(s.length - 1) >> 1]!) / 2 : NaN;
};
type Opening = Awaited<ReturnType<typeof open>>;
const spans = (o: Opening, prefix: string) => o.spans.filter((s) => s.name.startsWith(prefix));
const last = (o: Opening, prefix: string) => Math.max(...spans(o, prefix).map((s) => s.to ?? NaN));
/** What the way consists of. */
const STAGES: Record<string, (o: Opening) => number> = {
  'adapter there': (o) => last(o, 'adapter'),
  'main script in': (o) => o.files.find((f) => /^main.*\.js$/.test(f.name))?.to ?? NaN,
  'device there': (o) => last(o, 'device'),
  'first program begun': (o) => Math.min(...spans(o, 'program').map((s) => s.from)),
  'last program ready': (o) =>
    Math.max(
      ...spans(o, 'program')
        .filter((s) => s.to! <= o.given!)
        .map((s) => s.to!),
    ),
  'ephemeris in': (o) => o.files.find((f) => f.name.endsWith('.seph'))?.to ?? NaN,
  'tables begun': (o) => Math.min(...spans(o, 'atmosphere lookups').map((s) => s.from)),
  'tables ready': (o) => last(o, 'atmosphere lookups'),
  'first frame given': (o) => o.given!,
  'FIRST FRAME ON THE GPU DONE': (o) => o.first!,
};

const report: { scene: string; build: string; openings: Opening[] }[] = [];
for (const [scene, query] of Object.entries(SCENES)) {
  if (!scene.includes(option('only'))) continue;
  const sites = Object.fromEntries(
    await Promise.all(Object.entries(builds).map(async ([name, dir]) => [name, await serve(dir)] as const)),
  );
  const profiles: Record<string, string> = {};
  if (again)
    for (const [name, { url }] of Object.entries(sites))
      await visit(url, query, (profiles[name] = mkdtempSync(join(tmpdir(), 'stellune-start-'))));
  const openings: Record<string, Opening[]> = Object.fromEntries(Object.keys(builds).map((name) => [name, []]));
  for (let round = 0; round < rounds; round++) {
    const names = Object.keys(builds);
    for (const name of round % 2 ? names.reverse() : names)
      openings[name]!.push(await open(sites[name]!.url, query, profiles[name]));
  }
  for (const profile of Object.values(profiles)) rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  for (const { server } of Object.values(sites)) server.close();
  console.log(
    `\n${scene}${phone ? ', the network of a phone' : ''}${free ? ', tables for nothing' : ''}${again ? ', been here before' : ''}`,
  );
  for (const [stage, at] of Object.entries(STAGES))
    console.log(
      `  ${stage.padEnd(28)}` +
        Object.entries(openings)
          .map(
            ([name, all]) =>
              `${name} ${median(all.map(at)).toFixed(0).padStart(6)} [${all.map((o) => at(o).toFixed(0)).join(' ')}]`,
          )
          .join('   '),
    );
  for (const [build, all] of Object.entries(openings)) {
    report.push({ scene, build, openings: all });
    const programs = [...new Set(all.flatMap((o) => spans(o, 'program').map((s) => s.name)))];
    const took = programs.map((name) => ({
      name: name.slice(9),
      ms: median(
        all.flatMap((o) =>
          spans(o, name)
            .filter((s) => s.name === name && s.to)
            .map((s) => s.to! - s.from),
        ),
      ),
    }));
    console.log(
      `  ${build}, programs, ms: ` +
        took
          .sort((a, b) => b.ms - a.ms)
          .map(({ name, ms }) => `${name} ${ms.toFixed(0)}`)
          .join(' · '),
    );
  }
}
mkdirSync(root + 'checks/out', { recursive: true });
writeFileSync(`${root}checks/out/start-${option('name', 'last')}.json`, JSON.stringify(report, null, 1));
