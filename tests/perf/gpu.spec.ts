import { test, expect } from '../fixtures/stellune.ts';
import { writeFile } from 'node:fs/promises';
import { skyCases } from '../config/skyCases.ts';
import { performancePreset } from './preset.ts';

test('GPU pass timings and first-frame shader diagnostics', async ({
  page,
  stellune,
}, testInfo) => {
  await stellune.open(true);
  await page.waitForFunction(() => !!window.__stelluneLab);
  await page.evaluate(() => window.__stelluneLab!.setGpuTiming(true));
  await performancePreset(page, skyCases.find((value) => value.id === 'day')!.preset);
  const diagnostics = await page.evaluate(() => window.__stelluneLab!.performance());
  expect(diagnostics.firstFrame!.cpuMs).toBeGreaterThan(0);
  expect(diagnostics.firstFrame!.programsAfter).toBeGreaterThanOrEqual(
    diagnostics.firstFrame!.programsBefore,
  );
  expect(diagnostics.gpu.pending).toBeLessThanOrEqual(96);
  if (diagnostics.gpu.supported) {
    for (const pass of [
      'planetary-photometry',
      'planetary-reductions',
      'atmosphere',
      'sky-view',
      'sky-meter',
      'scene',
      'perception',
    ]) {
      expect(diagnostics.gpu.passes[pass]!.count, pass).toBeGreaterThan(0);
      expect(diagnostics.gpu.passes[pass]!.medianMs, pass).toBeGreaterThanOrEqual(0);
    }
  } else {
    expect(diagnostics.gpu.passes).toEqual({});
  }
  const path = testInfo.outputPath('gpu-and-first-frame.json');
  await writeFile(path, JSON.stringify(diagnostics, null, 2));
  await testInfo.attach('gpu-and-first-frame', {
    path,
    contentType: 'application/json',
  });
  await page.evaluate(() => window.__stelluneLab!.setGpuTiming(false));
});
