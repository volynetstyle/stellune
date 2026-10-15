import { createWriteStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { test, expect, inspectClient } from '../fixtures/stellune.ts';
import { skyCases } from '../config/skyCases.ts';
import { performancePreset } from './preset.ts';

test('60-second paused production stability trace', async ({
  page,
  stellune,
  browserName,
}, testInfo) => {
  test.skip(process.env.STELLUNE_STABILITY !== '1', 'Opt in to the 60-second Chrome trace.');
  test.skip(browserName !== 'chromium', 'Chrome tracing and memory counters require CDP.');
  test.setTimeout(120_000);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const traceComplete = new Promise<string>((resolve) => {
    cdp.once('Tracing.tracingComplete', (event) => resolve(event.stream!));
  });
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline,v8,blink.user_timing,disabled-by-default-v8.cpu_profiler',
    transferMode: 'ReturnAsStream',
  });
  await stellune.open(true);
  await performancePreset(page, skyCases.find((value) => value.id === 'day')!.preset);
  const before = await page.evaluate(() => ({
    lighting: window.__stelluneLab!.lighting(),
    performance: window.__stelluneLab!.performance(),
  }));
  const client = await inspectClient(page);
  const memory: { elapsedMs: number; metrics: Record<string, number> }[] = [];
  const start = Date.now();
  const recordMemory = async () => {
    const result = await cdp.send('Performance.getMetrics');
    memory.push({
      elapsedMs: Date.now() - start,
      metrics: Object.fromEntries(result.metrics.map(({ name, value }) => [name, value])),
    });
  };
  await recordMemory();
  // GPU queries are separately opt-in so an uninstrumented FPS/memory run is reproducible.
  const gpuTiming = process.env.STELLUNE_GPU_TIMING === '1';
  await page.evaluate((enabled) => window.__stelluneLab!.setGpuTiming(enabled), gpuTiming);
  const timingPromise = page.evaluate(async () => {
    const intervals: number[] = [];
    const buckets: { second: number; frames: number }[] = [];
    const start = performance.now();
    let previous = start;
    while (previous - start < 60_000) {
      const now = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
      intervals.push(now - previous);
      const bucket = Math.floor((now - start) / 1000);
      const last = buckets.at(-1);
      if (last?.second === bucket) last.frames++;
      else buckets.push({ second: bucket, frames: 1 });
      previous = now;
    }
    intervals.sort((a, b) => a - b);
    return {
      elapsedMs: previous - start,
      frames: intervals.length,
      averageFps: (intervals.length * 1000) / (previous - start),
      medianMs: intervals[Math.floor(intervals.length / 2)]!,
      p95Ms: intervals[Math.floor(intervals.length * 0.95)]!,
      maxMs: intervals.at(-1)!,
      intervalsOver50Ms: intervals.filter((value) => value > 50).length,
      buckets,
    };
  });
  for (let second = 0; second < 60; second++) {
    await page.waitForTimeout(1000);
    await recordMemory();
  }
  const timings = await timingPromise;
  const after = await page.evaluate(() => ({
    lighting: window.__stelluneLab!.lighting(),
    performance: window.__stelluneLab!.performance(),
  }));
  await page.evaluate(() => window.__stelluneLab!.setGpuTiming(false));
  await cdp.send('Tracing.end');
  const handle = await traceComplete;
  const tracePath = testInfo.outputPath('stability-trace.json.gz');
  async function* traceChunks() {
    try {
      while (true) {
        const chunk = await cdp.send('IO.read', { handle, size: 1024 * 1024 });
        yield Buffer.from(chunk.data, chunk.base64Encoded ? 'base64' : 'utf8');
        if (chunk.eof) break;
      }
    } finally {
      await cdp.send('IO.close', { handle });
    }
  }
  await pipeline(Readable.from(traceChunks()), createGzip(), createWriteStream(tracePath));
  await cdp.detach();
  const report = {
    gpuTiming,
    timings,
    memory,
    before,
    after,
    client,
    note: 'Production preview, paused fixed daytime view. Trace/profiling adds overhead. No forced GC; heap variation alone does not establish a leak.',
  };
  const reportPath = testInfo.outputPath('stability-performance.json');
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  await testInfo.attach('stability-performance', {
    path: reportPath,
    contentType: 'application/json',
  });
  await testInfo.attach('chrome-performance-trace', {
    path: tracePath,
    contentType: 'application/gzip',
  });
  expect(timings.elapsedMs).toBeGreaterThanOrEqual(60_000);
  expect(after.lighting.frames).toBeGreaterThan(before.lighting.frames);
  expect(after.lighting.skyRenders).toBe(before.lighting.skyRenders);
  expect(after.lighting.integrations).toBe(before.lighting.integrations);
  expect(after.lighting.textureProjections).toBe(before.lighting.textureProjections);
  expect(after.performance.atmosphere).toEqual(before.performance.atmosphere);
  expect(after.performance.bufferResizes).toBe(before.performance.bufferResizes);
  expect(after.performance.psfBuilds).toBe(before.performance.psfBuilds);
});
