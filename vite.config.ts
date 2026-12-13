import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { render, routes, sitemap } from './src/site/pages.ts';

/**
 * WGSL for production: blocks between `// #if DEV` and `// #endif` (the checks' views) are dropped, and so are the
 * comments and indentation. WGSL has no string literals, so a comment is everything from // to the end of the line
 * and every block comment. The dev server serves the sources as they are.
 */
export function productionWgsl(source: string): string {
  return source
    .replace(/^[ \t]*\/\/ #if DEV\b[\s\S]*?^[ \t]*\/\/ #endif.*$/gm, '')
    // One pass, so that whichever comment starts first wins (a // line may hold /*, a block may hold //).
    .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

function wgsl(): Plugin {
  return {
    name: 'stellune-wgsl',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      const [path, query] = id.split('?');
      if (!path!.endsWith('.wgsl') || query !== 'raw') return;
      return `export default ${JSON.stringify(productionWgsl(readFileSync(path!, 'utf8')))};`;
    },
  };
}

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
      for (const route of routes) {
        const source = render(html, route);
        if (!route) index.source = source;
        else this.emitFile({ type: 'asset', fileName: route + '/index.html', source });
      }
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
    },
  };
}

export default defineConfig({
  // STELLUNE_BASE: the path the site is served under (GitHub Pages: /<repository>/).
  base: process.env.STELLUNE_BASE ?? '/',
  appType: 'mpa',
  optimizeDeps: { entries: ['index.html'] },
  plugins: [wgsl(), staticPages()],
  server: { port: 5180, host: '127.0.0.1' },
  build: { target: 'es2023', assetsInlineLimit: 0 },
  assetsInclude: ['**/*.wgsl'],
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
} as never);
