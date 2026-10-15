import { test, expect } from '../fixtures/stellune.ts';
import { writeFile } from 'node:fs/promises';

test('resize coalesces buffers and keeps the PSF for width-only changes', async ({
  page,
  stellune,
}) => {
  await page.addInitScript(() => {
    const Original = window.ResizeObserver;
    const callbacks: (() => void)[] = [];
    window.ResizeObserver = class extends Original {
      constructor(callback: ResizeObserverCallback) {
        super(callback);
        callbacks.push(() => callback([], this));
      }
    };
    Object.assign(window, { notifyResize: () => callbacks.forEach((callback) => callback()) });
  });
  await stellune.open(true);
  await expect(page.locator('#sky-viewport')).toHaveAttribute('data-psf-ready', 'true');
  const result = await page.evaluate(async () => {
    const lab = window.__stelluneLab!;
    const canvas = document.querySelector<HTMLCanvasElement>('#sky-viewport')!;
    const notify = (window as unknown as { notifyResize(): void }).notifyResize;
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const flush = async () => {
      // rAF owns the resize; allow its 100 ms allocation interval to expire.
      const start = performance.now();
      while (performance.now() - start < 130) await frame();
    };
    await frame();
    const before = lab.performance();
    for (let i = 0; i < 20; i++) notify();
    await frame();
    const unchanged = lab.performance();
    canvas.style.width = `${canvas.clientWidth}px`;
    canvas.style.height = `${canvas.clientHeight}px`;
    for (let i = 1; i <= 10; i++) {
      canvas.style.width = `${before.viewport.width - i * 5}px`;
      notify();
    }
    const pending = lab.performance();
    await flush();
    const widthOnly = lab.performance();
    canvas.style.height = `${before.viewport.height - 50}px`;
    notify();
    await flush();
    const heightChanged = lab.performance();
    return { before, unchanged, pending, widthOnly, heightChanged };
  });
  expect(result.unchanged.bufferResizes).toBe(result.before.bufferResizes);
  expect(result.unchanged.psfBuilds).toBe(result.before.psfBuilds);
  expect(result.pending.bufferResizes).toBe(result.before.bufferResizes);
  expect(result.pending.viewport.width).toBe(result.before.viewport.width - 50);
  expect(result.widthOnly.bufferResizes).toBe(result.before.bufferResizes + 1);
  expect(result.widthOnly.psfBuilds).toBe(result.before.psfBuilds);
  expect(result.heightChanged.bufferResizes).toBe(result.widthOnly.bufferResizes + 1);
  expect(result.heightChanged.psfBuilds).toBe(result.widthOnly.psfBuilds + 1);
});

test('continuous resize keeps camera geometry current and bounds GPU allocations', async ({
  page,
  stellune,
}, testInfo) => {
  await stellune.open(true);
  await expect(page.locator('#sky-viewport')).toHaveAttribute('data-psf-ready', 'true');
  const result = await page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('#sky-viewport')!;
    const lab = window.__stelluneLab!;
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const before = lab.performance();
    canvas.style.height = `${canvas.clientHeight}px`;
    const start = performance.now();
    for (let i = 1; i <= 20; i++) {
      canvas.style.width = `${before.viewport.width - i * 5}px`;
      await frame();
      await frame();
    }
    const elapsedMs = performance.now() - start;
    const afterDrag = lab.performance();
    const settledAt = performance.now();
    while (performance.now() - settledAt < 130) await frame();
    return { before, afterDrag, settled: lab.performance(), elapsedMs };
  });
  expect(result.afterDrag.viewport.width).toBe(result.before.viewport.width - 100);
  expect(result.afterDrag.bufferResizes - result.before.bufferResizes).toBeLessThanOrEqual(
    Math.ceil(result.elapsedMs / 100) + 1,
  );
  expect(result.afterDrag.bufferResizes - result.before.bufferResizes).toBeLessThan(20);
  expect(result.settled.viewport.bufferWidth).toBe(result.settled.viewport.width);
  expect(result.settled.psfBuilds).toBe(result.before.psfBuilds);
  const path = testInfo.outputPath('resize-performance.json');
  await writeFile(path, JSON.stringify(result, null, 2));
  await testInfo.attach('resize-performance', { path, contentType: 'application/json' });
});
