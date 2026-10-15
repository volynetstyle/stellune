import { defineConfig } from '@playwright/test';
import { projects } from './tools/testing/projects.ts';

export default defineConfig({
  testDir: './tests',
  testMatch: ['perf/**/*.spec.ts', 'smoke/**/*.spec.ts', 'e2e/lighting.spec.ts'],
  workers: 1,
  timeout: 90_000,
  outputDir: 'test-results/startup',
  reporter: [['line']],
  projects: [
    {
      ...projects[0]!,
      use: {
        ...projects[0]!.use,
      },
    },
  ],
  use: { baseURL: 'http://127.0.0.1:5174', trace: 'on' },
  webServer: {
    command: 'node node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 5174 --strictPort',
    url: 'http://127.0.0.1:5174',
    reuseExistingServer: true,
  },
});
