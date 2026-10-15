import { test, expect } from '../fixtures/stellune.ts';

test('certified width changes rebuild the PSF because angular sampling depends on aspect', async ({
  page,
  stellune,
}) => {
  await stellune.open(true);
  await expect(page.locator('#sky-viewport')).toHaveAttribute('data-psf-ready', 'true');
  await stellune.settings();
  await page.getByLabel('Sky projection', { exact: true }).selectOption('certified');
  const result = await page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('#sky-viewport')!;
    const before = window.__stelluneLab!.performance();
    canvas.style.height = `${canvas.clientHeight}px`;
    canvas.style.width = `${canvas.clientWidth - 100}px`;
    const start = performance.now();
    while (performance.now() - start < 250)
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    return { before, after: window.__stelluneLab!.performance() };
  });
  expect(result.after.psfBuilds).toBe(result.before.psfBuilds + 1);
  expect(result.after.viewport.bufferWidth).toBe(result.after.viewport.width);
});
