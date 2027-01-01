// What is done to the built site as a whole, on its files as they ship: the planetarium's scripts named in its page, the map of
// the site, the offline copy, and the compressed files for hosts that do not compress by themselves.
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import type { AstroIntegration } from 'astro';
import type { Plugin } from 'vite';
import { filesIn } from './files.ts';
import { offlineCopy } from './pwa.ts';

/** Keeps the files of the planetarium's chunk with all that it needs before it runs. */
function planetarium(scripts: Set<string>): Plugin {
  return {
    name: 'stellune:planetarium',
    apply: 'build',
    applyToEnvironment: ({ name }) => name === 'client',
    generateBundle(_, bundle) {
      const add = (file: string) => {
        const chunk = bundle[file];
        if (chunk?.type !== 'chunk' || scripts.has(file)) return;
        scripts.add(file);
        chunk.imports.forEach(add);
      };
      for (const [file, chunk] of Object.entries(bundle))
        if (chunk.type === 'chunk' && chunk.facadeModuleId?.replaceAll('\\', '/').endsWith('/src/app/main.ts'))
          add(file);
    },
  };
}

const PLACE = /<meta name="planetarium"[^>]*>/;

export function release(): AstroIntegration {
  const scripts = new Set<string>();
  let base: string, site: string, root: string, publicDir: string;
  return {
    name: 'stellune:release',
    hooks: {
      'astro:config:setup': ({ updateConfig }) => {
        updateConfig({ vite: { plugins: [planetarium(scripts)] } });
      },
      'astro:config:done': ({ config }) => {
        base = config.base.replace(/\/?$/, '/');
        site = config.site!;
        root = fileURLToPath(config.root);
        publicDir = fileURLToPath(config.publicDir);
      },
      'astro:build:done': async ({ dir, logger }) => {
        const dist = fileURLToPath(dir);
        if (!scripts.size) throw new Error('Missing the planetarium');

        // A page finds the scripts of the planetarium only when its first script runs, unless it is told of them.
        const sky = join(dist, 'sky/index.html'),
          html = await readFile(sky, 'utf8');
        if (!PLACE.test(html)) throw new Error('The page of the sky has no place for its scripts');
        const links = [...scripts]
          .map((path) => `<link rel="modulepreload" crossorigin href="${base}${path}">`)
          .join('');
        await writeFile(sky, html.replace(PLACE, links));

        // The pages that there are, and no list of them kept beside. The address of the map stays what it is.
        const built = (await filesIn(dist)).filter((file) => !existsSync(join(publicDir, file)));
        const pages = built.flatMap((file) => /^(?:(.*\/))?index\.html$/.exec(file)?.slice(1) ?? []);
        await writeFile(
          join(dist, 'sitemap.xml'),
          `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${pages
            .map((path) => `<url><loc>${new URL(path ?? '', site).href}</loc></url>`)
            .join('')}</urlset>`,
        );

        logger.info(await offlineCopy({ dist, publicDir, root, base }));

        for (const file of [...built, 'sw.js']) {
          if (!/\.(css|html|js)$/.test(file)) continue;
          const bytes = await readFile(join(dist, file));
          if (bytes.length < 1024) continue;
          for (const [extension, compress] of [
            ['br', brotliCompressSync],
            ['gz', gzipSync],
          ] as const) {
            const small = compress(bytes);
            if (small.length < bytes.length) await writeFile(join(dist, `${file}.${extension}`), small);
          }
        }
        logger.info(`${pages.length} pages, the planetarium in ${scripts.size} scripts`);
      },
    },
  };
}
