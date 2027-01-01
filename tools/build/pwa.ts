// The service worker and the lists it works from. Runs after the pages are written, on the files as they ship.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { transform } from 'esbuild';
import { LANDSCAPES, REGIONAL } from '../../src/app/places/landscapes.ts';
import type { Offline, Pack, Release, Store } from '../../src/pwa/packs.ts';
import { filesIn } from './files.ts';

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

/** What is for hosts and search engines, or is written here. */
const ASIDE = ['sitemap.xml', 'robots.txt', 'offline.json', 'sw.js', '404.html'];

/** Writes the service worker and its lists beside the files of `dist`, and returns what to say of it. */
export async function offlineCopy(site: { dist: string; publicDir: string; root: string; base: string }) {
  const { dist, publicDir, root, base } = site;
  const paths = await filesIn(dist);
  const content = new Map<string, Uint8Array>();
  for (const path of paths) content.set(path, await readFile(join(dist, path)));

  const stores: Store[] = [],
    data = new Set<string>();
  for (const [group, prefixes] of Object.entries(GROUPS)) {
    const own = paths.filter((path) => prefixes.some((prefix) => path.startsWith(prefix)) && !data.has(path));
    if (!own.length) throw new Error(`No files in ${group}`);
    const hash = createHash('sha256');
    for (const path of own) hash.update(path).update(sha(content.get(path)!).digest());
    const cache = `stellune-${group}-${hash.digest('hex').slice(0, 12)}`;
    for (const prefix of prefixes) stores.push([prefix, cache]);
    for (const path of own) data.add(path);
  }

  // This decade's ephemeris and the next go with the wide sky.
  const decade = Math.floor(new Date().getUTCFullYear() / 10) * 10;
  const far = (path: string) => {
    const year = Number(CHUNK.exec(path)?.[1] ?? decade);
    return year < decade || year > decade + 10;
  };
  const pack = (wanted: (path: string) => boolean): Pack => {
    const files = [...data].filter(wanted);
    return { bytes: files.reduce((n, path) => n + content.get(path)!.length, 0), files };
  };
  const offline: Offline = {
    stores,
    packs: {
      wide: pack((path) => !CLOSE.test(path) && !named(path) && !far(path)),
      close: pack((path) => CLOSE.test(path)),
      places: pack(named),
      years: pack(far),
    },
  };
  for (const [id, { files }] of Object.entries(offline.packs))
    if (!files.length) throw new Error(`Nothing in the ${id} download`);
  const listed = JSON.stringify(offline);
  await writeFile(join(dist, 'offline.json'), listed);

  const shell: Record<string, string> = {};
  const add = (path: string, source: string | Uint8Array | undefined) => {
    if (source === undefined) throw new Error(`Missing ${path}`);
    shell[path.replace(/(^|\/)index\.html$/, '$1')] = 'sha256-' + sha(source).digest('base64');
  };
  // What the build has made: the pages, the scripts, the styles and the fonts.
  for (const [path, bytes] of content)
    if (!data.has(path) && !ASIDE.includes(path) && !existsSync(join(publicDir, path))) add(path, bytes);
  add('offline.json', listed);
  for (const path of SHELL) add(path, content.get(path));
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
  const { code } = await transform(await readFile(join(root, 'src/pwa/sw.ts'), 'utf8'), {
    loader: 'ts',
    target: 'es2022',
    format: 'iife',
    minify: true,
    define: { RELEASE: JSON.stringify(release) },
  });
  await writeFile(join(dist, 'sw.js'), code);
  return (
    `Offline: ${Object.keys(ordered).length} files in the shell, ` +
    Object.entries(offline.packs)
      .map(([id, { bytes, files }]) => `${id} ${(bytes / 1e6).toFixed(1)} MB in ${files.length} files`)
      .join(', ')
  );
}
