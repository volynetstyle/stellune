// What the cost checks share: a build under a dev server, one of its scenes on a page, and measurements of that page.
// baseline.mts records one build, ablate.mts compares several with parts of them taken out.
import { resolve } from 'node:path';
import type { Browser, CDPSession, Page } from 'playwright-core';
import type { Sky } from '../src/astro/sky.ts';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { View } from '../src/render/projection.ts';
import type { Options } from '../src/render/state.ts';
import type { FrameTiming } from '../src/render/timer.ts';
import { benign, openSky } from './browser.mts';
import { serveSource, type Source } from './server.ts';

export interface Size {
  width: number;
  height: number;
  ratio: number;
}
/** `1920x1080` or, with device pixels per CSS pixel, `390x844@3`. */
export function sizeOf(text: string): Size {
  const [width, height, ratio = 1] = text.split(/[x@]/).map(Number);
  if (!(width! > 0 && height! > 0 && ratio > 0)) throw Error('Not a size: ' + text);
  return { width: width!, height: height!, ratio };
}
/** Replacements in files of the application, as the page loads them. The files on disk stay as they are. */
export type Edits = Record<string, [string | RegExp, string][]>;

/** Servers, one per checkout. */
export class Builds {
  private readonly servers = new Map<string, Source>();
  async url(root: string) {
    const path = resolve(root);
    let source = this.servers.get(path);
    if (!source) {
      const n = this.servers.size;
      this.servers.set(path, (source = await serveSource(path, 5440 + n, `vite-measure-${n}`)));
    }
    return source.url;
  }
  async close() {
    for (const source of this.servers.values()) await source.close();
  }
}

interface Scope {
  stellune: {
    renderer: RenderState & Inspected;
    readonly sky: Sky;
    state: { view: View; options: Options; rate: number; utcMs: number };
  };
}

export async function openScene(
  browser: Browser,
  url: string,
  query: string,
  size: Size,
  {
    edits = {},
    init = [],
    draw,
    prepare,
  }: { edits?: Edits; init?: (() => void)[]; draw?: boolean; prepare?: (page: Page) => Promise<unknown> } = {},
) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.ratio,
  });
  const page = await context.newPage(),
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !benign(m.text())) errors.push(m.text().slice(0, 1500));
  });
  for (const [file, changes] of Object.entries(edits))
    await page.route(`**/${file}*`, async (route) => {
      const response = await route.fetch(),
        text = await response.text();
      const raw = /export default (".*")/s.exec(text);
      let source = (raw ? (JSON.parse(raw[1]!) as string) : text).replaceAll('\r\n', '\n');
      for (const [from, to] of changes) {
        const next = source.replace(from, () => to);
        if (next === source) errors.push(`${file} has no ${from}`);
        source = next;
      }
      await route.fulfill({ response, body: raw ? 'export default ' + JSON.stringify(source) : source });
    });
  for (const script of init) await page.addInitScript(script);
  await prepare?.(page);
  await openSky(page, `${url}?${query}&presentation=native`, { draw }).catch((error: Error) => {
    throw Error([error.message, ...errors].join('\n'));
  });
  if (errors.length) throw Error(errors.join('\n'));
  return { page, errors, close: () => context.close() };
}

export interface GpuRun {
  width: number;
  height: number;
  frames: number;
  timed: number;
  total: number;
  cpu: number;
  passes: Record<string, number>;
  runs: Record<string, number>;
}
/** How a frame differs from the one before: in nothing but the time of twinkling, by a turn of a few pixels, or by a new sky. */
export type Motion = 'still' | 'turning' | 'relit';

/**
 * GPU time of each pass, medians in ms. Frames are submitted back to back, so that the GPU keeps its clock: between the
 * frames of a display it lets the clock drop, and a pass takes several times as long. The app draws none meanwhile.
 */
export function gpuTimes(page: Page, motion: Motion, bursts = 36): Promise<GpuRun> {
  return page.evaluate(
    async ({ motion, bursts }) => {
      const { renderer: r, sky, state } = (window as unknown as Scope).stellune,
        own = r.render;
      const draw = own.bind(r),
        frame = () => new Promise(requestAnimationFrame);
      r.render = () => {};
      if (!r.enableTimer()) throw Error('No timestamp queries');
      const timer = r.timer!,
        kept: FrameTiming[] = [],
        cpu: number[] = [],
        step = motion === 'turning' ? 2.37 * r.view.pixelAngle : 0;
      let n = 0;
      const burst = (keep: boolean) => {
        for (let k = 0; k < 4; k++, n++) {
          if (motion === 'relit') r.invalidateSky();
          const row = timer.beginFrame(n),
            start = performance.now();
          draw(sky, { ...state.view, azimuth: state.view.azimuth + step * n }, state.options, 0, 10 + n / 60, 1);
          if (keep) {
            cpu.push(performance.now() - start);
            kept.push(row);
          }
        }
      };
      // The skies of the place that no frame has needed yet are made once, a few per frame (src/render/skyTable.ts). Builds
      // before it have no such table.
      const { table } = r.skyMap as { table?: { whole: boolean } };
      while (table && !table.whole && globalThis.skiesAhead !== false) {
        burst(false);
        await frame();
        await timer.drain();
      }
      for (let k = 0; k < 14; k++) {
        burst(false);
        await frame();
        if (k % 2) await timer.drain();
      }
      for (let k = 0; k < bursts; k++) {
        burst(true);
        await frame();
        if (k % 2) await timer.drain();
      }
      await timer.drain();
      r.timer = undefined;
      r.render = own;
      const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;
      const done = kept.filter((f) => f.status === 'complete'),
        labels = new Set(done.flatMap((f) => f.labels));
      const of = (f: FrameTiming, label: string) =>
        f.labels.reduce((sum, l, i) => sum + (l === label ? f.passes![i]! : 0), 0);
      return {
        width: r.view.width,
        height: r.view.height,
        frames: kept.length,
        timed: done.length,
        total: median(done.map((f) => f.ms!)),
        cpu: median(cpu),
        passes: Object.fromEntries([...labels].map((l) => [l, median(done.map((f) => of(f, l)))])),
        runs: Object.fromEntries(
          [...labels].map((l) => [l, done.filter((f) => f.labels.includes(l)).length / done.length]),
        ),
      };
    },
    { motion, bursts },
  );
}

/**
 * What a view holds, as a SHA-256 of every pixel of each target, with the eye just adapted: the scene is kept times an
 * exposure of the moment it was drawn in, so two pages at rest hold the same light in different numbers.
 */
export function picture(page: Page): Promise<Record<string, string>> {
  return page.evaluate(async () => {
    const { renderer: r, sky, state } = (window as unknown as Scope).stellune,
      own = r.render;
    r.render = () => {};
    r.readapt();
    own.call(r, sky, state.view, state.options, 0, 10, 1);
    const hash = async (data: Float32Array<ArrayBuffer>) =>
      [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))]
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    const hashes: Record<string, string> = { adaptation: await hash(new Float32Array(await r.readAdaptation())) };
    for (const target of ['scene', 'points', ...(r.scene.lunar ? ['lunar' as const] : [])] as const)
      hashes[target] = await hash(
        new Float32Array((await r.readScene(0, 0, r.view.width, r.view.height, target)).data),
      );
    r.render = own;
    return hashes;
  });
}

/** Before the page's scripts: a ledger of what the page asks of WebGPU. Read and emptied by `ledger`. */
export function countCalls() {
  const counts: Record<string, number> = {},
    bytes: Record<string, number> = {},
    live: Record<string, number> = {};
  /** Bytes of all that is live, and the most of them since the ledger was read. */
  let total = 0,
    peak = 0;
  const keep = (key: string, size: number) => {
    add(live, key, size);
    total += size;
    peak = Math.max(peak, total);
  };
  const add = (to: Record<string, number>, key: string, n = 1) => {
    to[key] = (to[key] ?? 0) + n;
  };
  const wrap = (
    type: { prototype: object } | undefined,
    name: string,
    before: (self: never, args: never) => void,
    after?: (result: never) => void,
  ) => {
    if (!type) return;
    const proto = type.prototype as Record<string, (...args: never[]) => unknown>,
      native = proto[name]!;
    proto[name] = function (this: never, ...args: never[]) {
      before(this, args as never);
      const result = native.apply(this, args);
      after?.(result as never);
      return result;
    };
  };
  const sized = (resource: GPUBuffer | GPUTexture, size: number) => {
    const key =
      ('usage' in resource && resource instanceof GPUBuffer ? 'buffer ' : 'texture ') + (resource.label || '(unnamed)');
    keep(key, size);
    const destroy = resource.destroy.bind(resource);
    resource.destroy = () => {
      keep(key, -size);
      size = 0;
      destroy();
    };
  };
  for (const name of ['createBindGroup', 'createBuffer', 'createTexture', 'createSampler', 'createCommandEncoder'])
    wrap(
      GPUDevice,
      name,
      () => add(counts, name),
      (result: GPUBuffer | GPUTexture) => {
        if (name === 'createBuffer') sized(result, result instanceof GPUBuffer ? result.size : 0);
        if (name !== 'createTexture' || !(result instanceof GPUTexture)) return;
        const t = result,
          block = /^(bc|astc)/.test(t.format),
          m = /^(rgba|rg|r|bgra)(8|16|32)/.exec(t.format);
        let size = 0;
        for (let i = 0; i < t.mipLevelCount; i++) {
          const w = Math.max(1, t.width >> i),
            h = Math.max(1, t.height >> i),
            deep = t.dimension === '3d' ? Math.max(1, t.depthOrArrayLayers >> i) : t.depthOrArrayLayers;
          size +=
            deep *
            t.sampleCount *
            (block ? 16 * Math.ceil(w / 4) * Math.ceil(h / 4) : w * h * (m ? (m[1]!.length * Number(m[2])) / 8 : 4));
        }
        sized(t, size);
      },
    );
  wrap(GPUTexture, 'createView', () => add(counts, 'createView'));
  wrap(GPUBuffer, 'mapAsync', (self: GPUBuffer) => add(counts, 'mapAsync ' + self.label));
  for (const name of ['copyBufferToBuffer', 'copyTextureToBuffer'])
    wrap(GPUCommandEncoder, name, () => add(counts, name));
  for (const name of ['beginRenderPass', 'beginComputePass'])
    wrap(GPUCommandEncoder, name, (_: never, [d]: [GPUObjectDescriptorBase]) => {
      add(counts, name);
      add(counts, 'pass ' + (d?.label ?? ''));
    });
  for (const type of [GPURenderPassEncoder, GPUComputePassEncoder])
    for (const name of ['setPipeline', 'setBindGroup']) wrap(type, name, () => add(counts, name));
  for (const name of ['draw', 'drawIndirect', 'setScissorRect'])
    wrap(GPURenderPassEncoder, name, () => add(counts, name));
  wrap(GPUComputePassEncoder, 'dispatchWorkgroups', (self: GPUComputePassEncoder, [x, y = 1, z = 1]: number[]) => {
    add(counts, 'dispatchWorkgroups');
    add(counts, 'groups ' + self.label, x! * y * z);
  });
  wrap(GPUQueue, 'submit', () => add(counts, 'submit'));
  wrap(GPUQueue, 'writeTexture', () => add(counts, 'writeTexture'));
  wrap(
    GPUQueue,
    'writeBuffer',
    (_: never, [buffer, , data, start = 0, size]: [GPUBuffer, number, ArrayBuffer | Uint8Array, number?, number?]) => {
      const unit = 'BYTES_PER_ELEMENT' in data ? data.BYTES_PER_ELEMENT : 1;
      add(counts, 'writeBuffer');
      add(bytes, buffer.label, size === undefined ? data.byteLength - start * unit : size * unit);
    },
  );
  Object.assign(window, {
    ledger: () => {
      const taken = { counts: { ...counts }, bytes: { ...bytes }, live: { ...live }, total, peak };
      peak = total;
      for (const o of [counts, bytes]) for (const k in o) delete o[k];
      return taken;
    },
  });
}

type Ledger = Record<'counts' | 'bytes' | 'live', Record<string, number>>;
/** What the running app asks of WebGPU per frame it draws, and the bytes it keeps. The page was opened with `countCalls`. */
export async function callsPerFrame(page: Page, ms = 2500) {
  const { taken, frames } = await page.evaluate(async (ms) => {
    const {
        ledger,
        stellune: { renderer: r },
      } = window as unknown as Scope & { ledger(): Ledger },
      draw = r.render;
    let frames = 0;
    ledger();
    r.render = function (...args) {
      frames++;
      draw.apply(r, args);
    };
    await new Promise((done) => setTimeout(done, ms));
    r.render = draw;
    return { taken: ledger(), frames };
  }, ms);
  const per = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v / frames]));
  return {
    frames,
    counts: per(taken.counts),
    bytes: per(taken.bytes),
    live: Object.fromEntries(Object.entries(taken.live).filter(([, v]) => v > 0)),
  };
}

interface ProfileNode {
  id: number;
  callFrame: { functionName: string; url: string };
  children?: number[];
  deoptReason?: string;
}
/** The main thread while the app runs by itself: the animation callback, then its time by function, ms per frame. */
export async function mainThread(page: Page, pan: boolean, seconds = 4) {
  const callbacks = await page.evaluate(
    async ({ pan, ms }) => {
      const { renderer: r, state } = (window as unknown as Scope).stellune,
        draw = r.render,
        raf = window.requestAnimationFrame;
      const took: number[] = [],
        render: number[] = [],
        every: number[] = [];
      let drew = false,
        last = 0;
      r.render = function (...args) {
        const start = performance.now();
        draw.apply(r, args);
        render.push(performance.now() - start);
        drew = true;
      };
      window.requestAnimationFrame = (callback) =>
        raf.call(window, (now) => {
          drew = false;
          if (pan) state.view.azimuth = (state.view.azimuth + 2.37 * r.view.pixelAngle) % (2 * Math.PI);
          const start = performance.now();
          callback(now);
          if (!drew) return;
          took.push(performance.now() - start);
          if (last) every.push(now - last);
          last = now;
        });
      await new Promise((done) => setTimeout(done, ms));
      r.render = draw;
      const at = (v: number[], q: number) =>
        [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))]!;
      const stat = (v: number[]) => ({ p50: at(v, 0.5), p95: at(v, 0.95), p99: at(v, 0.99) });
      return { frames: took.length, callback: stat(took), render: stat(render), interval: stat(every) };
    },
    { pan, ms: 1000 * seconds },
  );
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
  const frames = () =>
    page.evaluate(() => (window as unknown as Scope).stellune.renderer.points.uniform && performance.now());
  const start = await frames();
  await cdp.send('Profiler.start');
  await page.waitForTimeout(1000 * seconds);
  const { profile } = (await cdp.send('Profiler.stop')) as unknown as {
    profile: { nodes: ProfileNode[]; samples: number[]; timeDeltas: number[] };
  };
  const drawn = ((await frames()) - start) / callbacks.interval.p50;
  const nodes = new Map(profile.nodes.map((n) => [n.id, n])),
    self = new Map<string, number>(),
    deopts: string[] = [];
  const name = ({ callFrame: f }: ProfileNode) => {
    const file = /\/src\/(.*?)(\?|$)/.exec(f.url)?.[1];
    return file
      ? `${f.functionName || '(anonymous)'} · ${file}`
      : f.functionName.startsWith('(')
        ? f.functionName
        : `${f.functionName || '(anonymous)'} · browser`;
  };
  for (const n of profile.nodes)
    if (n.deoptReason && n.deoptReason !== 'no reason') deopts.push(`${name(n)}: ${n.deoptReason}`);
  profile.samples.forEach((id, i) => {
    const key = name(nodes.get(id)!);
    self.set(key, (self.get(key) ?? 0) + profile.timeDeltas[i]! / 1000);
  });
  const top = [...self]
    .filter(([k]) => k !== '(idle)' && k !== '(root)')
    .sort((a, b) => b[1] - a[1])
    .slice(0, 25);
  return { ...callbacks, self: Object.fromEntries(top.map(([k, v]) => [k, v / drawn])), deopts };
}

/** What `pace` gives a page. */
export interface Paced {
  /** Draws so many frames, one after the other. */
  run(frames: number): Promise<void>;
  /** While `timed`, the milliseconds that the animation callbacks take add up in `spent`. */
  timed: boolean;
  spent: number;
  /** The turning of the camera that `pacedScene` began last. */
  turn?: () => void;
}
/** Before the page's scripts: frames without a screen to wait for. Nothing is allocated here where src/ asks for one. */
export function pace() {
  const { requestAnimationFrame: next, cancelAnimationFrame: cancel } = window,
    w = window as unknown as Paced & Scope,
    pause = new MessageChannel(),
    /** Above any number that the browser has given. */
    FIRST = 1 << 24;
  type Asked = (FrameRequestCallback | undefined)[];
  /** The callbacks for the next frame and those of this one, with the number of the first. */
  let asked: Asked = new Array<undefined>(16).fill(undefined),
    called: Asked = [...asked],
    count = 0,
    calls = 0,
    askedFrom = FIRST,
    calledFrom = FIRST,
    now = 0;
  window.requestAnimationFrame = (frame) => {
    if (!now) return next.call(window, frame);
    asked[count] = frame;
    return askedFrom + count++;
  };
  window.cancelAnimationFrame = (id) => {
    if (id < FIRST) return cancel.call(window, id);
    if (id >= askedFrom) asked[id - askedFrom] = undefined;
    else if (id >= calledFrom) called[id - calledFrom] = undefined;
  };
  w.timed = false;
  w.spent = 0;
  w.run = async (frames) => {
    if (!now) {
      now = performance.now();
      // What has been asked of the browser before comes from it.
      for (let i = 0; i < 2; i++) await new Promise((done) => next.call(window, done));
      now = performance.now();
    }
    for (let i = 0; i < frames; i++) {
      now += 1000 / 60;
      const own = asked;
      asked = called;
      called = own;
      calledFrom = askedFrom;
      askedFrom += count;
      calls = count;
      count = 0;
      const from = w.timed ? performance.now() : 0;
      for (let j = 0; j < calls; j++) called[j]?.(now);
      if (w.timed) w.spent += performance.now() - from;
      // Whatever else the page has to do between two frames, and the GPU's answers to what they asked of it.
      await new Promise((done) => {
        pause.port1.onmessage = done;
        pause.port2.postMessage(0);
      });
      if (i % 4 === 3) await w.stellune.renderer.device.queue.onSubmittedWorkDone();
    }
  };
}

/** Another scene in a page of `pace`: its first frames are drawn, the later ones are encoded and not submitted. */
export const pacedScene = (page: Page, query: string, pan = false) =>
  page.evaluate(
    async ({ query, pan }) => {
      const w = window as unknown as Paced & Scope,
        { state } = w.stellune,
        q = new URLSearchParams(query),
        angle = (key: string) => (Number(q.get(key)) * Math.PI) / 180;
      state.utcMs = Date.parse(q.get('t')!);
      state.rate = Number(q.get('rate'));
      state.view.azimuth = angle('az');
      state.view.elevation = angle('el');
      state.view.fov = angle('fov');
      w.turn = undefined;
      // The eye adapts to the scene in its first frame, and the names go by the eye: these are drawn.
      skipFrames(true);
      skipFrames(false);
      await w.run(2);
      await w.stellune.renderer.device.queue.onSubmittedWorkDone();
      skipFrames(true);
      if (!pan) return;
      const turn = (w.turn = () => {
        if (w.turn !== turn) return;
        state.view.azimuth = (state.view.azimuth + 0.002) % (2 * Math.PI);
        requestAnimationFrame(turn);
      });
      requestAnimationFrame(turn);
    },
    { query, pan },
  );

/** What is open beside the sky of a paced page. */
export interface Panels {
  /** Chosen by its name in the search, and whether what is said of it is opened, once its sky is known. */
  object?: string;
  words?: boolean;
  settings?: boolean;
}
/** The state of the panels that a case asks for, whatever it was. */
export const arrange = (page: Page, { object, words = false, settings = false }: Panels) =>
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

type HeapNode = {
  callFrame: { functionName: string; url: string; lineNumber: number };
  selfSize: number;
  children: HeapNode[];
};
/** A window of so many frames of `pace`: bytes a frame on the JS heap, garbage included, in all and by site of src/, the
 *  largest first. `all` names the lines, and apart from them what they called in the browser. */
export async function allocations(page: Page, cdp: CDPSession, count: number, all = false) {
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.startSampling', {
    samplingInterval: 64,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  } as never);
  await page.evaluate((frames) => (window as unknown as Paced).run(frames), count);
  const { profile } = (await cdp.send('HeapProfiler.stopSampling')) as unknown as { profile: { head: HeapNode } };
  const by = new Map<string, number>();
  let total = 0;
  const walk = (n: HeapNode, ours: string | undefined) => {
    const f = n.callFrame;
    const at = f.url.match(/\/src\/(.*?)(\?|$)/)?.[1];
    const site = at ? `${f.functionName || '(anonymous)'} (${at}${all ? ':' + (f.lineNumber + 1) : ''})` : undefined;
    const here = site ?? (all && ours && f.functionName ? `${ours.split(' › ')[0]} › ${f.functionName}` : ours);
    if (n.selfSize && here) {
      by.set(here, (by.get(here) ?? 0) + n.selfSize / count);
      total += n.selfSize;
    }
    for (const c of n.children) walk(c, here);
  };
  walk(profile.head, undefined);
  return { perFrame: total / count, sites: [...by].sort((x, y) => y[1] - x[1]) };
}
