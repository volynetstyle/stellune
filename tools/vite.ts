import reflexStore from '@volynets/reflex-store/vite';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { projectPath } from './lib/project.ts';
import { build, createServer, type Plugin } from 'vite';
import { LOCALES, requestLocale } from '../src/data/localization/locale.ts';
import { createInitialState } from '../src/app/initialState.ts';

export function offlineBundle(): Plugin {
  let outputDirectory: string;
  return {
    name: 'stellune-offline-bundle',
    apply: 'build',
    configResolved(config) {
      outputDirectory = resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const templateHtml = await readFile(resolve(outputDirectory, 'index.html'), 'utf8');
      const renderer = await createServer({
        configFile: false,
        plugins: [reflexStore()],
        server: { middlewareMode: true },
        appType: 'custom',
      });
      try {
        const { renderDocument } = await renderer.ssrLoadModule('/src/server/render.tsx');
        for (const locale of LOCALES) {
          const html = renderDocument(templateHtml, createInitialState(new Date(), locale));
          await writeFile(resolve(outputDirectory, `offline-${locale}.html`), html);
          if (locale === 'en') await writeFile(resolve(outputDirectory, 'offline.html'), html);
        }
      } finally {
        await renderer.close();
      }
      // Pages' source bundler cannot erase Reflex stores. Ship an already transformed Worker.
      await build({
        configFile: false,
        plugins: [reflexStore()],
        ssr: { target: 'webworker', noExternal: true },
        build: {
          ssr: projectPath('src/server/worker.ts'),
          outDir: outputDirectory,
          emptyOutDir: false,
          minify: true,
          rolldownOptions: { output: { entryFileNames: '_worker.js', inlineDynamicImports: true } },
        },
      });
      const files: string[] = [];
      const walk = async (folder: string, prefix = '') => {
        for (const entry of await readdir(folder, { withFileTypes: true })) {
          const name = `${prefix}${entry.name}`;
          if (entry.isDirectory()) await walk(resolve(folder, entry.name), `${name}/`);
          else if (
            name !== 'sw.js' &&
            name !== '_headers' &&
            name !== '_routes.json' &&
            name !== '_worker.js'
          )
            files.push(name);
        }
      };
      await walk(outputDirectory);
      files.sort();
      const template = await readFile(projectPath('tools/offline-worker.js'), 'utf8');
      // Large maps and precision kernels are cached only after the observer requests them.
      const coreFiles = files.filter(
        (file) => !file.startsWith('planetary/') && !file.startsWith('textures/'),
      );
      const hash = createHash('sha256');
      hash.update(template);
      hash.update(await readFile(resolve(outputDirectory, '_worker.js')));
      for (const file of files)
        hash.update(file).update(await readFile(resolve(outputDirectory, file)));
      const version = hash.digest('hex').slice(0, 16);
      await writeFile(
        resolve(outputDirectory, 'sw.js'),
        template
          .replace('__STELLUNE_VERSION__', JSON.stringify(version))
          .replace('__STELLUNE_ASSETS__', JSON.stringify(coreFiles.map((file) => `/${file}`))),
      );
    },
  };
}

export function previewShell(): Plugin {
  return {
    name: 'stellune-preview-shell',
    configurePreviewServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (
          request.method !== 'GET' ||
          new URL(request.url ?? '/', 'http://localhost').pathname !== '/'
        )
          return next();
        try {
          response.setHeader('Content-Type', 'text/html; charset=utf-8');
          response.end(
            await readFile(
              resolve(server.config.root, server.config.build.outDir, 'offline.html'),
              'utf8',
            ),
          );
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export function developmentSsr(): Plugin {
  return {
    name: 'stellune-development-ssr',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const accept = request.headers.accept ?? '';
        const url = request.url ?? '/';
        const pathname = new URL(url, 'http://localhost').pathname;
        if (request.method !== 'GET' || !accept.includes('text/html') || pathname !== '/') {
          return next();
        }

        try {
          const template = await readFile(resolve(server.config.root, 'index.html'), 'utf8');
          const { renderDocument } = await server.ssrLoadModule('/src/server/render.tsx');
          const headers = new Headers();
          if (request.headers['accept-language'])
            headers.set('accept-language', String(request.headers['accept-language']));
          if (request.headers.cookie) headers.set('cookie', request.headers.cookie);
          const locale = requestLocale(new Request(`http://localhost${url}`, { headers }));
          const source = renderDocument(template, createInitialState(new Date(), locale));
          const html = await server.transformIndexHtml(url, source);

          response.statusCode = 200;
          response.setHeader('Content-Type', 'text/html; charset=utf-8');
          response.setHeader('Cache-Control', 'no-store');
          response.setHeader('Content-Language', locale);
          response.end(html);
        } catch (cause) {
          const error = cause instanceof Error ? cause : new Error(String(cause));
          server.ssrFixStacktrace(error);
          next(error);
        }
      });
    },
  };
}
