import { test, expect, inspectClient } from '../fixtures/stellune.ts';
import { skyCases } from '../config/skyCases.ts';

test('lighting frame timings', async ({ page, stellune }, testInfo) => {
  await stellune.open(true);
  await stellune.preset(skyCases.find((value) => value.id === 'day')!.preset);
  const before = await page.evaluate(() => window.__stelluneLab!.lighting());
  const timings = await page.evaluate(async () => {
    const samples: number[] = [];
    let previous = performance.now();
    for (let i = 0; i < 60; i++) {
      const now = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
      if (i > 5) samples.push(now - previous);
      previous = now;
    }
    samples.sort((a, b) => a - b);
    return {
      medianMs: samples[Math.floor(samples.length / 2)],
      p95Ms: samples[Math.floor(samples.length * 0.95)],
    };
  });
  expect(timings.medianMs).toBeGreaterThan(0);
  const after = await page.evaluate(() => window.__stelluneLab!.lighting());
  expect(after.frames).toBeGreaterThan(before.frames + 30);
  expect(after.skyRenders).toBe(before.skyRenders);
  expect(after.integrations).toBe(before.integrations);
  expect(after.textureProjections).toBe(before.textureProjections);
  const report = {
    timings,
    before,
    after,
    client: await inspectClient(page),
    note: 'Frame intervals on this host; no hardware-independent FPS budget.',
  };
  console.log(JSON.stringify(report));
  await testInfo.attach('lighting-performance', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  });
});
