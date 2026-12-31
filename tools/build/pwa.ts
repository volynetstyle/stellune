// The service worker and the lists it works from. Runs after the pages are written, on the files as they ship.
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { transformWithEsbuild, type Plugin } from 'vite';
import { LANDSCAPES, REGIONAL } from '../../src/app/places/landscapes.ts';
import type { Offline, Pack, Release, Store } from '../../src/pwa/packs.ts';

/** Public files every page needs. The rest of public/ is kept as it is read. */
const SHELL = ['mark.svg', 'stars.svg', 'manifest.webmanifest', 'icons/192.png'];
/** Landscapes that no region asks for. */
const NAMED = LANDSCAPES.filter((id) => !(REGIONAL as readonly string[]).includes(id)).map(
  (id) => `data/landscapes/${id}.`,
);
const named = (path: string) => NAMED.some((prefix) => path.startsWith(prefix));
/**
 * Public files that change together, each group in its own cache. A file belongs to the first group that names it. The
 * landscapes of the regions have theirs to themselves: one more place to choose does not drop what a device has of them.
 */
const GROUPS: Record<string, string[]> = {
  sky: ['data/sky/'],
  ephemeris: ['data/ephemeris/'],
  places: NAMED,
  landscapes: ['data/landscapes/'],
  pictures: ['data/milkyway.avif', 'data/starlight-', 'textures/', 'atlas/'],
};
/** Star tiles drawn only in narrow fields (LEVEL_CONES in src/render/starTiles.ts), their catalogue identities, and where Gaia's
 *  archive has the rest. */
const CLOSE = /^data\/sky\/((sources\/)?(hyg|gaia)\/L[3-9]\/|archive)/;
const CHUNK = /^data\/ephemeris\/.*-(\d{4})\.seph$/;

const sha = (data: string | Uint8Array) => createHash('sha256').update(data);

export function offlineCopy(): Plugin {
  let base: string, dir: string, root: string;
  return {
    name: 'stellune:offline',
    apply: 'build',
    configResolved(config) {
      ({ base, publicDir: dir, root } = config);
    },
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const paths = (await readdir(dir, { recursive: true, withFileTypes: true }))
          .filter((entry) => entry.isFile())
          .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
          .sort();
        const content = new Map<string, Uint8Array>();
        for (const path of paths) content.set(path, await readFile(join(dir, path)));

        const stores: Store[] = [],
          data: string[] = [];
        for (const [group, prefixes] of Object.entries(GROUPS)) {
          const own = paths.filter(
            (path) => prefixes.some((prefix) => path.startsWith(prefix)) && !data.includes(path),
          );
          if (!own.length) this.error(`No files in ${group}`);
          const hash = createHash('sha256');
          for (const path of own) hash.update(path).update(sha(content.get(path)!).digest());
          const cache = `stellune-${group}-${hash.digest('hex').slice(0, 12)}`;
          for (const prefix of prefixes) stores.push([prefix, cache]);
          data.push(...own);
        }

        // This decade's ephemeris and the next go with the wide sky.
        const decade = Math.floor(new Date().getUTCFullYear() / 10) * 10;
        const far = (path: string) => {
          const year = Number(CHUNK.exec(path)?.[1] ?? decade);
          return year < decade || year > decade + 10;
        };
        const pack = (files: string[]): Pack => ({
          bytes: files.reduce((n, path) => n + content.get(path)!.length, 0),
          files,
        });
        const offline: Offline = {
          stores,
          packs: {
            wide: pack(data.filter((path) => !CLOSE.test(path) && !named(path) && !far(path))),
            close: pack(data.filter((path) => CLOSE.test(path))),
            places: pack(data.filter(named)),
            years: pack(data.filter(far)),
          },
        };
        for (const [id, { files }] of Object.entries(offline.packs))
          if (!files.length) this.error(`Nothing in the ${id} download`);
        const listed = JSON.stringify(offline);
        this.emitFile({ type: 'asset', fileName: 'offline.json', source: listed });

        const shell: Record<string, string> = {};
        const add = (path: string, source: string | Uint8Array) => {
          shell[path] = 'sha256-' + sha(source).digest('base64');
        };
        for (const item of Object.values(bundle)) {
          if (['sitemap.xml', 'robots.txt', 'offline.json', '404.html'].includes(item.fileName)) continue;
          add(item.fileName.replace(/(^|\/)index\.html$/, '$1'), item.type === 'chunk' ? item.code : item.source);
        }
        add('offline.json', listed);
        for (const path of SHELL) add(path, content.get(path) ?? this.error(`Missing public/${path}`));
        const ordered = Object.fromEntries(Object.entries(shell).sort(([a], [b]) => (a < b ? -1 : 1)));
        const release: Release = {
          base,
          stores,
          shell: ordered,
          cache:
            'stellune-shell-' +
            sha(JSON.stringify([ordered, stores]))
              .digest('hex')
              .slice(0, 12),
        };
        const source = join(root, 'src/pwa/sw.ts');
        const { code } = await transformWithEsbuild(await readFile(source, 'utf8'), source, {
          loader: 'ts',
          target: 'es2022',
          format: 'iife',
          minify: true,
          sourcemap: false,
          define: { RELEASE: JSON.stringify(release) },
        });
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: code });
        this.info(
          `Offline: ${Object.keys(ordered).length} files in the shell, ` +
            Object.entries(offline.packs)
              .map(([id, { bytes, files }]) => `${id} ${(bytes / 1e6).toFixed(1)} MB in ${files.length} files`)
              .join(', '),
        );
      },
    },
  };
}
