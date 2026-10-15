import { defineConfig } from '@playwright/test';
import config from './playwright.config.ts';

const externalURL = process.env.STELLUNE_TEST_URL;

export default defineConfig({
  ...config,
  testMatch: ['offline/**/*.spec.ts', 'e2e/i18n.spec.ts'],
  projects: config.projects?.filter((project) => project.name === 'desktop-chromium'),
  use: { ...config.use, baseURL: externalURL ?? 'http://127.0.0.1:4173' },
  ...(externalURL
    ? {}
    : {
        webServer: {
          command:
            'node node_modules/wrangler/bin/wrangler.js pages dev dist --ip 127.0.0.1 --port 4173',
          url: 'http://127.0.0.1:4173',
          reuseExistingServer: false,
          timeout: 60000,
        },
      }),
});
