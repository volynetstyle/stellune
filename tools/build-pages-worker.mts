import reflexStore from '@volynets/reflex-store/vite';
import { build } from 'vite';
import { projectPath } from './lib/project.ts';

// Wrangler's Functions bundler does not run the compile-time store transform.
// Bundle the server with the same plugin as the client before Wrangler sees it.
await build({
  configFile: false,
  publicDir: false,
  plugins: [reflexStore()],
  resolve: { alias: { '@engine': projectPath('src/engine') } },
  ssr: { target: 'webworker', noExternal: true },
  build: {
    target: 'es2022',
    ssr: projectPath('functions/worker.ts'),
    outDir: projectPath('dist'),
    emptyOutDir: false,
    minify: true,
    rolldownOptions: {
      output: { entryFileNames: '_worker.js', codeSplitting: false },
    },
  },
});
