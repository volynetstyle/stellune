import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores([
    '**/node_modules/**',
    'dist/**',
    '.cache/**',
    '.tmp/**',
    '.pixi/**',
    '.tools/**',
    '.wrangler/**',
    '.pnpm-store/**',
    'artifacts/**',
    'playwright-report/**',
    'test-results/**',
    'notes/**',
  ]),
  {
    files: ['**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: { 'no-constant-binary-expression': 'error' },
  },
  {
    files: ['**/*.{ts,mts,cts,tsx}'],
    extends: [tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['tools/offline-worker.js'],
    languageOptions: {
      globals: {
        ...globals.serviceworker,
        __STELLUNE_VERSION__: 'readonly',
        __STELLUNE_ASSETS__: 'readonly',
      },
    },
  },
  prettier,
]);
