import { test, expect } from '../fixtures/stellune.ts';

test('hydrates, creates HDR WebGL2 and draws a first frame', async ({ page, stellune }) => {
  await stellune.open();
  expect(
    await page.locator('#sky-viewport').evaluate((canvas) => {
      const gl = (canvas as HTMLCanvasElement).getContext('webgl2');
      return !!gl && !!gl.getExtension('EXT_color_buffer_float');
    }),
  ).toBe(true);
  await expect(page.getByTestId('simulation-time')).toHaveAttribute('datetime', /Z$/);
  await expect(page.locator('#sky-viewport')).toHaveAttribute('data-layers-ready', 'true');
  await expect(page.locator('#sky-viewport')).toHaveAttribute('data-psf-ready', 'true');
});
