// What a visitor downloads: every module of the build by its size in the bundle, and the shader declarations that the build drops.
import { build } from 'vite';
import { readFileSync, readdirSync } from 'node:fs';
import { optimizeWgsl } from '../../tools/build/wgsl.ts';
const rows: [string, string, number][] = [], chunks: string[] = [];
await build({ logLevel: 'info', plugins: [{ name: 'sizes', enforce: 'post', generateBundle(_: unknown, bundle: any) {
  for (const c of Object.values(bundle) as any[]) if (c.type === 'chunk') { chunks.push(`${c.fileName} ${c.code.length}`); for (const [id, m] of Object.entries(c.modules) as any) rows.push([c.fileName, id.replace(process.cwd() + '/', ''), m.renderedLength]); }
} }] });
console.log(chunks.join('\n'));
for (const [c, id, n] of rows.sort((a, b) => b[2] - a[2]).slice(0, 70)) console.log(String(n).padStart(8), id, ' in ', c);
const dir = 'src/render/shaders/', sources = new Map(readdirSync(dir).filter((f) => f.endsWith('.wgsl')).map((f) => [f, readFileSync(dir + f, 'utf8')]));
for (const [f, s] of optimizeWgsl(sources)) { const before = [...sources.get(f)!.matchAll(/^(?:@\w+(?:\([^)]*\))?\s*)*(?:fn|const|struct|alias|override|var(?:<[^>]*>)?)\s+(\w+)/gm)].map((m) => m[1]); console.log(f, sources.get(f)!.length, '→', s.code.length, 'dropped', s.removed, before.length); }
