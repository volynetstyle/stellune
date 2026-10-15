import { test as base, expect, type Page } from '@playwright/test';
import { arch, cpus, platform, release } from 'node:os';
import { writeFile } from 'node:fs/promises';
import type { SkyPreset } from '../../src/app/lab.ts';

export class Stellune {
  constructor(readonly page: Page) {}

  async open(lab = false) {
    await this.page.goto(lab ? '/?lab=sky' : '/');
    await expect(this.page.locator('main')).toHaveAttribute('data-responsive-ready', 'true');
    await expect(this.page.locator('#sky-viewport')).toHaveAttribute('data-scene-ready', 'true', {
      timeout: 20_000,
    });
    await expect(this.page.locator('.scene-error')).not.toBeVisible();
  }

  async settings() {
    const panel = this.page.getByRole('complementary', {
      name: 'Observation settings',
      exact: true,
    });
    if (!(await panel.isVisible())) {
      await this.page.getByRole('button', { name: 'Observation settings', exact: true }).click();
    }
    await expect(this.page.getByLabel('Observing location')).toBeVisible();
  }

  async objects() {
    const panel = this.page.getByRole('complementary', {
      name: 'Objects and observing conditions',
    });
    if (!(await panel.isVisible())) {
      await this.page.getByRole('button', { name: 'Sky objects', exact: true }).click();
    }
  }

  async pause() {
    const button = this.page.getByRole('button', { name: 'Pause time', exact: true });
    if (await button.isVisible()) await button.click();
    await expect(this.page.locator('main')).toHaveAttribute('data-time-scale', '0');
  }

  async setDate(date: string) {
    await this.settings();
    const input = this.page.getByLabel('Date and time UTC');
    await input.fill(date.replace(/Z$/, '').replace(/\.\d+$/, ''));
    await input.dispatchEvent('change');
    await expect(this.page.getByTestId('simulation-time')).toHaveAttribute(
      'datetime',
      new Date(date).toISOString(),
    );
  }

  async preset(preset: SkyPreset) {
    await this.page.waitForFunction(() => !!window.__stelluneLab);
    await this.page.evaluate((value) => window.__stelluneLab!.setPreset(value), preset);
    await expect(this.page.locator('#sky-viewport')).toHaveAttribute('data-layers-ready', 'true');
    await expect(this.page.locator('#sky-viewport')).toHaveAttribute('data-psf-ready', 'true');
    await expect(this.page.getByTestId('simulation-time')).toHaveAttribute(
      'datetime',
      new Date(preset.date).toISOString(),
    );
    // Exposure is intentionally adaptive. This is a settling period, not a performance budget.
    await this.page.waitForTimeout(4500);
  }
}

type Fixtures = {
  stellune: Stellune;
  fatalErrors: string[];
  runtimeIdentity: Record<string, unknown>;
};

export async function inspectClient(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('#sky-viewport');
    const gl = canvas?.getContext('webgl2');
    const debug = gl?.getExtension('WEBGL_debug_renderer_info');
    return {
      userAgent: navigator.userAgent,
      hardwareConcurrency: navigator.hardwareConcurrency,
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
      canvas: canvas
        ? {
            width: canvas.width,
            height: canvas.height,
            cssWidth: canvas.clientWidth,
            cssHeight: canvas.clientHeight,
          }
        : null,
      webgl2: !!gl,
      hdr: !!gl?.getExtension('EXT_color_buffer_float'),
      gpuVendor: gl && debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : null,
      gpuRenderer: gl && debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
    };
  });
}

export const test = base.extend<Fixtures>({
  fatalErrors: [
    async ({ page }, use, testInfo) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (
          message.type() === 'error' &&
          /THREE|WebGL|shader|TypeError|ReferenceError/i.test(message.text())
        ) {
          errors.push(message.text());
        }
      });
      await use(errors);
      await testInfo.attach('browser-errors', {
        body: JSON.stringify(errors, null, 2),
        contentType: 'application/json',
      });
      expect(errors, 'browser/shader errors').toEqual([]);
    },
    { auto: true },
  ],
  stellune: async ({ page }, use) => {
    await use(new Stellune(page));
  },
  runtimeIdentity: [
    async ({ page, browser, browserName }, use, testInfo) => {
      const host = {
        os: platform(),
        release: release(),
        arch: arch(),
        cpuModel: cpus()[0]?.model,
        cpuCount: cpus().length,
        node: process.version,
      };
      const identity: Record<string, unknown> = {
        project: testInfo.project.name,
        browser: browserName,
        browserVersion: browser.version(),
        channel: testInfo.project.use.channel ?? 'bundled-default',
        deviceProfile: testInfo.project.metadata['deviceProfile'],
        emulated: true,
        host,
      };
      await use(identity);
      const client = await inspectClient(page).catch((error) => ({
        inspectionError: String(error),
      }));
      Object.assign(identity, { client });
      const path = testInfo.outputPath('environment.json');
      await writeFile(path, JSON.stringify(identity, null, 2));
      await testInfo.attach('environment', { path, contentType: 'application/json' });
    },
    { auto: true },
  ],
});

export { expect };
