import { fileURLToPath } from 'node:url';
import { defineConfig, fontProviders } from 'astro/config';
import { quantJsx } from './tools/build/jsx.ts';
import { internalFields, productionWgsl } from './tools/build/production.ts';
import { release } from './tools/build/release.ts';
import { address, assetsInclude, base, define } from './tools/build/settings.ts';

const shaders = fileURLToPath(new URL('./src/render/shaders/', import.meta.url));
/** A name with a hash in it may be kept for good (public/_headers). */
const hashed = (chunk: { name: string }) => `assets/${chunk.name.replace(/\..*/, '')}-[hash].js`;
const assetFileNames = 'assets/[name]-[hash][extname]';

// The static pages (src/pages) and the planetarium, which is one of them (src/pages/sky.astro). Every page is a whole HTML file.
export default defineConfig({
  site: address,
  base,
  trailingSlash: 'always',
  // The other way takes the spaces between the links of a sentence.
  compressHTML: true,
  build: { format: 'directory', assets: 'assets', inlineStylesheets: 'never' },
  server: { port: 5180, host: '127.0.0.1' },
  devToolbar: { enabled: false },
  // A page is asked for when its link is pointed at or touched, so that it is there by the click.
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
  fonts: [
    {
      provider: fontProviders.local(),
      name: 'Manrope',
      cssVariable: '--font-manrope',
      fallbacks: ['sans-serif'],
      options: {
        variants: [
          {
            src: ['@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2'],
            weight: '200 800',
            style: 'normal',
          },
        ],
      },
    },
    {
      provider: fontProviders.local(),
      name: 'Newsreader',
      cssVariable: '--font-newsreader',
      fallbacks: ['Georgia', 'serif'],
      options: {
        variants: (['normal', 'italic'] as const).map((style) => ({
          src: [`@fontsource-variable/newsreader/files/newsreader-latin-standard-${style}.woff2`] as [string],
          weight: '200 800',
          style,
        })) as [{ src: [string]; weight: string; style: 'normal' }],
      },
    },
  ],
  integrations: [release()],
  vite: {
    define,
    assetsInclude,
    plugins: [quantJsx(), productionWgsl(shaders), internalFields()],
    // Found here and not at their first import, which would reload the page: the map of time zones, and what only a worker
    // imports (src/astro/archivePage.ts).
    optimizeDeps: { include: ['@photostructure/tz-lookup', 'fzstd', 'reflex-quant'] },
    build: {
      assetsInlineLimit: 0,
      cssMinify: 'esbuild',
      sourcemap: false,
      rolldownOptions: { output: { assetFileNames } },
    },
    environments: {
      client: {
        build: {
          rolldownOptions: { output: { entryFileNames: hashed, chunkFileNames: hashed, assetFileNames } },
        },
      },
    },
  },
});
