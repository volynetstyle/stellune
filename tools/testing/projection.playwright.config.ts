import { defineConfig } from '@playwright/test';
import { projects } from './projects.ts';
import { projectPath } from '../lib/project.ts';

export default defineConfig({
  testDir: '../../tests',
  testMatch: ['e2e/projection.spec.ts'],
  grep: /controller|shaders|photometry/,
  projects,
  workers: 1,
  timeout: 90000,
  reporter: [['line']],
  outputDir: '../../test-results/projection-standalone',
  use: {
    baseURL: 'http://127.0.0.1:5175',
    locale: 'en-US',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    cwd: projectPath(),
    command: 'node node_modules/vite/bin/vite.js --config tools/testing/projection.vite.config.ts',
    url: 'http://127.0.0.1:5175',
    reuseExistingServer: true,
  },
});
