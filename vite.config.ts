import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5180, host: '127.0.0.1' },
  build: { target: 'es2023', assetsInlineLimit: 0 },
  assetsInclude: ['**/*.wgsl'],
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
} as never);
