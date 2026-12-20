// Run alongside bench.mts on identical hardware. One sample per submitted render, collected after
// the window. All hooks are confined to the test page. The frame span excludes setup submissions.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import type { RenderState } from '../src/render/frame.ts';
import type { Inspected } from '../src/render/inspect.ts';
import type { FrameTiming } from '../src/render/timer.ts';
import { benign, launchChrome, root, startServer } from './browser.mts';
import { BENCH_SCENES } from './scenes.mts';

const seconds = Number(process.argv[2] ?? 8);
assert.ok(Number.isFinite(seconds) && seconds >= 1 && seconds <= 120, 'Expected 1–120 seconds');
const warmup = 2000;
const viewport = { width: 1920, height: 1080 };
const timing = !process.argv.includes('--untimed');
const jobs = [
  ...Object.entries(BENCH_SCENES).map(([name, query]) => ({ name, query, adaptive: false, motion: false })),
  ...[false, true].map((adaptive) => ({
    name: adaptive ? 'motion-adaptive' : 'motion-native',
    query: BENCH_SCENES['night-wide']!,
    adaptive,
    motion: true,
  })),
];

interface Sample {
  id: number;
  now: number;
  utc: number;
  render: number;
  callback: number;
  width: number;
  height: number;
  groups: number;
  lighting: number;
  map: number;
  meter: number;
  gpu?: FrameTiming;
}

interface Scope {
  stellune: { renderer: RenderState & Inspected; state: { rate: number } };
  trace: { sample?: Sample; renders: number; callbacks: number };
}

function stats(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const q = (p: number) => sorted[Math.floor(sorted.length * p)]!;
  return { count: sorted.length, p50: q(0.5), p95: q(0.95), p99: q(0.99) };
}

function summary(rows: Sample[]) {
  const coverage: Record<string, number> = {};
  for (const row of rows) {
    const status = row.gpu?.status ?? (timing ? 'unsupported' : 'disabled');
    coverage[status] = (coverage[status] ?? 0) + 1;
  }
  const intervals = rows.slice(1).map((r, i) => r.now - rows[i]!.now);
  const misses = intervals.reduce((n, dt) => n + Math.max(0, Math.round((dt * 60) / 1000) - 1), 0);
  return {
    gpu: stats(rows.flatMap((r) => (r.gpu?.status === 'complete' ? [r.gpu.ms!] : []))),
    coverage,
    cpuRender: stats(rows.map((r) => r.render)),
    cpuCallback: stats(rows.map((r) => r.callback)),
    submissionInterval: stats(intervals),
    missedAt60Hz: intervals.length ? misses / (misses + intervals.length) : null,
  };
}

const { server, url } = await startServer(5202);
const results = [];
const errors: string[] = [];
try {
  const browser = await launchChrome();
  try {
    for (const { name, query, adaptive, motion } of jobs) {
      const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error' && !benign(m.text())) errors.push(m.text());
      });
      // Identify the application's callback by the render it contains. Exclude the harness's own callbacks.
      await page.addInitScript(() => {
        const scope = window as unknown as Scope;
        const trace = (scope.trace = { renders: 0, callbacks: 0 } as Scope['trace']);
        const raf = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = (cb) =>
          raf((now) => {
            const n = trace.renders;
            const start = performance.now();
            cb(now);
            if (trace.renders !== n && trace.sample) {
              trace.sample.callback = performance.now() - start;
              trace.sample.now = now;
            }
          });
      });
      const q = new URLSearchParams(query);
      const rate = Number(q.get('rate') ?? 0);
      q.set('rate', '0');
      q.set('labels', '0');
      q.set('presentation', adaptive ? 'adaptive' : 'native');
      await page.goto(url + '?' + q.toString());
      await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, {
        timeout: 180000,
      });
      assert.equal(await page.evaluate(() => document.body.dataset.error), undefined);
      await page.waitForTimeout(warmup);
      const capture = await page.evaluate(
        async ({ rate, motion, seconds, timing }) => {
          const {
            stellune: { renderer: r, state },
            trace,
          } = window as unknown as Scope;
          const native = r.render;
          const timer = timing && r.enableTimer() ? r.timer : undefined;
          const rows: Sample[] = [];
          const tick = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
          const start = await tick();
          const canvas = r.surface.canvas;
          state.rate = rate;
          r.render = function (sky, view, options, dt, time, scale) {
            const id = ++trace.renders;
            const gpu = timer?.beginFrame(id);
            const begin = performance.now();
            native.call(r, sky, view, options, dt, time, scale);
            const elapsed = performance.now() - begin;
            const row = {
              id,
              now: NaN,
              utc: sky.instant.utcMs,
              render: elapsed,
              callback: NaN,
              width: canvas.width,
              height: canvas.height,
              groups: r.stars.count,
              lighting: r.frame.lighting.version,
              map: r.skyMap.version,
              meter: r.meterVersion,
              gpu,
            };
            trace.sample = row;
            rows.push(row);
          };
          const duration = seconds * 1000;
          const endMotion = duration * 0.8;
          let previous = 0,
            elapsed = 0;
          while (elapsed < duration) {
            elapsed = (await tick()) - start;
            trace.callbacks++;
            if (motion && elapsed >= duration * 0.1 && elapsed < endMotion) {
              // A repeatable wheel trace in wall time. The first and last windows are idle.
              const zoom = Math.sin(((elapsed - duration * 0.1) * Math.PI * 2) / (duration * 0.7)) * 120;
              canvas.dispatchEvent(
                new WheelEvent('wheel', {
                  clientX: 960,
                  clientY: 540,
                  deltaY: zoom - previous,
                  bubbles: true,
                  cancelable: true,
                }),
              );
              previous = zoom;
            }
          }
          r.render = native;
          r.timer = undefined;
          await timer?.drain();
          const a = r.device.adapterInfo;
          return {
            rows,
            start,
            callbacks: trace.callbacks,
            adapter: [a.vendor, a.architecture, a.description].join(' '),
            format: r.surface.format,
            timing: !!timer,
            dpr: devicePixelRatio,
          };
        },
        { rate, motion, seconds, timing },
      );
      await page.close();
      const { rows, start } = capture;
      assert.ok(rows.length && rows.every((r) => Number.isFinite(r.now + r.callback + r.render)));
      assert.ok(rows.every((r) => r.width === viewport.width && r.height === viewport.height));
      const moving = motion ? rows.filter((r) => r.now - start >= seconds * 100 && r.now - start < seconds * 800) : [];
      const metrics = summary(rows);
      const duringMotion = motion ? summary(moving) : undefined;
      results.push({ name, query: q.toString(), rate, ...capture, metrics, duringMotion });
      console.log(
        name,
        metrics.gpu,
        metrics.coverage,
        'CPU render',
        metrics.cpuRender,
        'callback',
        metrics.cpuCallback,
      );
      if (timing && metrics.gpu?.count !== rows.length) errors.push(name + ': incomplete GPU coverage');
    }
    const out = root + 'checks/out/';
    mkdirSync(out, { recursive: true });
    writeFileSync(
      out + (timing ? 'frame-budget.json' : 'frame-untimed.json'),
      JSON.stringify({ browser: browser.version(), seconds, warmup, viewport, errors, results }, null, 1),
    );
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
