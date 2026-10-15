import { defineConfig } from '@playwright/test';
import { resolveTestEnvironment } from './tools/testing/environment.ts';
import { projects } from './tools/testing/projects.ts';

const environment = resolveTestEnvironment();

export default defineConfig({
  testDir: './tests',
  testMatch: ['smoke/**/*.spec.ts', 'e2e/**/*.spec.ts', 'visual/**/*.spec.ts', 'perf/**/*.spec.ts'],
  projects,
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  outputDir: 'test-results',
  reporter: [['line'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: {
    locale: 'en-US',
    baseURL: environment.baseURL,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
  },
  ...(environment.external
    ? {}
    : {
        webServer: {
          command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5173 --strictPort',
          url: environment.baseURL,
          reuseExistingServer: !process.env.CI,
          timeout: 30_000,
        },
      }),
});
