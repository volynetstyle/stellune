import { fileURLToPath } from 'node:url';
import { quantJsx } from './tools/build/jsx.ts';
import { productionWgsl, precompressAssets, internalFields } from './tools/build/production.ts';
import { offlineCopy } from './tools/build/pwa.ts';
import { defineConfig, type Plugin } from 'vite';
import { address, render, robots, routes, sitemap } from './src/site/pages.ts';

const shaders = fileURLToPath(new URL('./src/render/shaders/', import.meta.url));

// Let Vite resolve the shared script, styles and fonts once. Each static URL
// gets its own complete HTML file, including both planetarium entry points.
function staticPages(): Plugin {
  return {
    name: 'stellune-pages',
    enforce: 'post',
    configurePreviewServer(server) {
      // Match static hosts that redirect directory URLs to their index.
      server.middlewares.use((req, res, next) => {
        const { pathname, search } = new URL(req.url!, 'http://localhost');
        if (pathname === '/' || !routes.includes(pathname.slice(1))) return next();
        res.writeHead(308, { Location: pathname + '/' + search });
        res.end();
      });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = new URL(req.url!, 'http://localhost').pathname;
        if (path === '/sitemap.xml') {
          res.setHeader('Content-Type', 'application/xml');
          return res.end(sitemap);
        }
        if (path === '/robots.txt') {
          res.setHeader('Content-Type', 'text/plain');
          return res.end(robots);
        }
        const route = path.slice(1).replace(/\/(index\.html)?$/, '');
        if (routes.includes(route)) req.url = '/index.html';
        next();
      });
    },
    transformIndexHtml(html, ctx) {
      if (!ctx.server) return html;
      const path = new URL(ctx.originalUrl ?? '/', 'http://localhost').pathname;
      const route = path.slice(1).replace(/\/?index\.html$|\/$/, '');
      return render(html, route);
    },
    generateBundle(_, bundle) {
      const index = bundle['index.html'];
      if (index?.type !== 'asset' || typeof index.source !== 'string') this.error('Missing HTML template');
      const html = index.source;
      // The planetarium's chunk with all that it needs before it runs.
      const scripts = new Set<string>();
      const add = (file: string) => {
        const chunk = bundle[file];
        if (chunk?.type !== 'chunk' || scripts.has(file)) return;
        scripts.add(file);
        chunk.imports.forEach(add);
      };
      for (const [file, chunk] of Object.entries(bundle))
        if (chunk.type === 'chunk' && chunk.facadeModuleId?.endsWith('/src/app/main.ts')) add(file);
      if (!scripts.size) this.error('Missing the planetarium');
      for (const route of routes) {
        const source = render(html, route, [...scripts]);
        if (!route) index.source = source;
        else this.emitFile({ type: 'asset', fileName: route + '/index.html', source });
      }
      this.emitFile({ type: 'asset', fileName: '404.html', source: render(html, '404', [...scripts]) });
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robots });
    },
  };
}

export default defineConfig({
  // STELLUNE_BASE: the path the site is served under (GitHub Pages: /<repository>/).
  base: process.env.STELLUNE_BASE ?? '/',
  appType: 'mpa',
  // What src/site/measured.ts goes by.
  define: {
    'import.meta.env.STELLUNE_ADDRESS': JSON.stringify(address),
    'import.meta.env.STELLUNE_BEACON': JSON.stringify(process.env.STELLUNE_BEACON ?? ''),
  },
  // Found here and not at their first import, which would reload the page: the map of time zones, and what only a worker
  // imports (src/astro/archivePage.ts).
  optimizeDeps: { entries: ['index.html'], include: ['@photostructure/tz-lookup', 'fzstd'] },
  plugins: [quantJsx(), productionWgsl(shaders), internalFields(), staticPages(), offlineCopy(), precompressAssets()],
  server: { port: 5180, host: '127.0.0.1' },
  build: {
    target: 'es2023',
    assetsInlineLimit: 0,
    minify: 'esbuild',
    cssMinify: 'esbuild',
    sourcemap: false,
    rollupOptions: { treeshake: true },
  },
  assetsInclude: ['**/*.wgsl'],
  // The first run on a cold disk takes longer than Vitest's 5 s to load the star survey and the ephemeris.
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 60_000, hookTimeout: 60_000 },
} as never);
