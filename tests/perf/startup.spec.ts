import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

test('cold and warm startup', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const samples = [];
  for (const cache of ['cold', 'warm']) {
    await page.goto('/');
    await expect(page.locator('canvas[data-scene-ready="true"]')).toBeVisible();
    const firstSkyObservedMs = await page.evaluate(() => performance.now());
    await expect(page.locator('canvas[data-layers-ready="true"]')).toBeVisible();
    const sample = await page.evaluate(
      ({ cache, firstSkyObservedMs }) => ({
        cache,
        firstSkyObservedMs,
        marks: performance
          .getEntriesByType('mark')
          .map(({ name, startTime }) => ({ name, startTime })),
        resources: performance.getEntriesByType('resource').map((entry) => {
          const resource = entry as PerformanceResourceTiming;
          return {
            name: resource.name,
            startTime: resource.startTime,
            duration: resource.duration,
            transferSize: resource.transferSize,
          };
        }),
      }),
      { cache, firstSkyObservedMs },
    );
    const firstSky = sample.marks.find((mark) => mark.name === 'first-correct-sky')!;
    expect(firstSky).toBeDefined();
    const shaderReady = sample.marks.find(
      (mark) => mark.name === 'stellune:critical-shaders-ready',
    )!;
    expect(shaderReady.startTime).toBeLessThanOrEqual(firstSky.startTime);
    expect(
      sample.marks.find((mark) => mark.name === 'stellune:enhanced')!.startTime,
    ).toBeGreaterThanOrEqual(firstSky.startTime);
    for (const resource of sample.resources.filter((resource) =>
      /secondaryLayers|constellationCatalog|textures\/moon\.jpg/.test(resource.name),
    )) {
      expect(resource.startTime).toBeGreaterThanOrEqual(firstSky.startTime);
    }
    samples.push(sample);
  }
  expect(errors).toEqual([]);
  const reportPath = testInfo.outputPath('startup-performance.json');
  await writeFile(reportPath, JSON.stringify(samples, null, 2));
  await testInfo.attach('startup-performance', {
    path: reportPath,
    contentType: 'application/json',
  });
});
