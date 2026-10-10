import reflexStore from '@volynets/reflex-store/vite';
import { defineConfig } from 'vite';
import { ENGINE_ROOT, developmentSsr, offlineBundle, previewShell } from './tools/vite.ts';

// reflex-dom 1.x supplies both the JSX runtime and reactive scheduler.
export default defineConfig({
  resolve: {
    alias: {
      '@engine': ENGINE_ROOT,
    },
  },
  plugins: [reflexStore(), developmentSsr(), offlineBundle(), previewShell()],
  server: { port: 3000, host: '127.0.0.1' },
  build: {
    target: 'es2022',
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'three', test: /node_modules[\\/]three/, minSize: 0 },
            {
              name: 'astronomy',
              test: /node_modules[\\/]astronomy-engine/,
              minSize: 0,
            },
            { name: 'catalog', test: /src[\\/]data[\\/]stars\.json/, minSize: 0 },
            {
              name: 'constellationCatalog',
              test: /src[\\/]data[\\/]constellations\.json/,
              minSize: 0,
            },
          ],
        },
      },
    },
  },
});
