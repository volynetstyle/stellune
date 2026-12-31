// The size and SHA-256 of every file of data the app asks for by name → src/roots.ts. The star tiles and the ephemeris
// are not here, nor is the index of Gaia's archive: their manifests, which are, give theirs.
//
//   pnpm data:roots        after any of these files was built again; tests/asset.test.ts fails until then
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const files = [
  'data/encyclopedia.json',
  'data/ephemeris/manifest.json',
  ...readdirSync(root + 'public/data/landscapes')
    .sort()
    .map((name) => 'data/landscapes/' + name),
  'data/milkyway.avif',
  'data/starlight-gaia.avif',
  'data/starlight-hyg.avif',
  'data/sky/archive.json',
  'data/sky/atlas.bin',
  'data/sky/catalog.bin',
  'data/sky/gaia.json',
  'data/sky/hosts-gaia.bin',
  'data/sky/hosts-hyg.bin',
  'data/sky/hyg.json',
  'data/sky/star-numbers.bin',
  ...readdirSync(root + 'public/textures')
    .sort()
    .map((name) => 'textures/' + name),
];
const rows = files.map((id) => {
  const bytes = readFileSync(`${root}public/${id}`);
  return `  '${id}': [${bytes.length}, '${createHash('sha256').update(bytes).digest('hex')}'],\n`;
});
writeFileSync(
  root + 'src/roots.ts',
  `// Written by \`pnpm data:roots\` (tools/build-roots.mts). Do not edit.
//
// The files of data the app asks for by name. This module is part of the scripts, so a release knows its data exactly:
// these files by this list, and through the manifests among them every star tile and ephemeris chunk.
import type { Asset } from './asset.ts';

/** Bytes and SHA-256, by path under public/. */
export const ROOTS = {
${rows.join('')}} as const;
export type RootId = keyof typeof ROOTS;

export const root = (id: RootId): Asset => ({ id, bytes: ROOTS[id][0], sha256: ROOTS[id][1] });
`,
);
console.log(`src/roots.ts: ${files.length} files`);
