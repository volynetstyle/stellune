import { defineConfig } from 'vitest/config';
import { quantJsx } from './tools/build/jsx.ts';
import { assetsInclude, define } from './tools/build/settings.ts';

export default defineConfig({
  define,
  assetsInclude,
  plugins: [quantJsx()],
  // The first run on a cold disk takes longer than Vitest's 5 s to load the star survey and the ephemeris.
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 60_000, hookTimeout: 60_000 },
});
