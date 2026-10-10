import { defineConfig } from 'vite';
import { projectPath } from '../lib/project.ts';

/** Shader and camera validation runs independently of the application's store/compiler. */
export default defineConfig({
  root: projectPath(),
  cacheDir: projectPath('.cache/vite-projection'),
  resolve: { alias: { '@engine': projectPath('src/engine') } },
  optimizeDeps: { entries: [projectPath('tools/testing/projection.html')] },
  build: {
    outDir: projectPath('artifacts/projection-standalone'),
    emptyOutDir: false,
    rolldownOptions: { input: projectPath('tools/testing/projection.html') },
  },
  server: { host: '127.0.0.1', port: 5175, strictPort: true },
});
