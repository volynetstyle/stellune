import { expect, type Page } from '@playwright/test';
import type { SkyPreset } from '../../src/app/lab.ts';

/** Renderer benchmarks verify the sampled observation directly through the lab bridge. */
export async function performancePreset(page: Page, preset: SkyPreset) {
  await page.waitForFunction(() => !!window.__stelluneLab);
  await page.evaluate((value) => window.__stelluneLab!.setPreset(value), preset);
  await expect(page.locator('#sky-viewport')).toHaveAttribute('data-layers-ready', 'true');
  await expect(page.locator('#sky-viewport')).toHaveAttribute('data-psf-ready', 'true');
  await expect
    .poll(() => page.evaluate(() => window.__stelluneLab!.snapshot()?.date.toISOString()))
    .toBe(new Date(preset.date).toISOString());
  expect(await page.evaluate(() => window.__stelluneLab!.snapshot()?.timeScale)).toBe(0);
  await page.waitForTimeout(4500);
}
