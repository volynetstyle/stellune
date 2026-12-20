import { readdir, readFile } from 'node:fs/promises';
import { normalizePath, transformWithEsbuild, type Plugin } from 'vite';
import { resolve } from 'node:path';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { optimizeWgsl } from './wgsl.ts';

// The shell and Vite may disagree about drive letter case on Windows.
const canonical = (path: string) => normalizePath(path).replace(/^[a-z](?=:)/, (drive) => drive.toUpperCase());

// Run on application modules after TypeScript lowering. A bundle-wide expression would
// also rewrite dependencies that were never checked by fieldMap.
export function internalFields(): Plugin {
  let root: string, src: string, mangleProps: RegExp, mangleCache: Record<string, string>;
  const application = (id: string) => /\.tsx?$/.test(id) && canonical(id).startsWith(src);
  return {
    name: 'stellune:fields',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      root = config.root;
      src = canonical(resolve(root, 'src')) + '/';
    },
    async buildStart() {
      const { fieldMap } = await import('./fields.ts');
      mangleCache = fieldMap(root);
      const fields = Object.keys(mangleCache);
      if (!fields.length) this.error('No internal fields found');
      mangleProps = new RegExp(`^(?:${fields.map((f) => f.replaceAll('$', '\\$')).join('|')})$`);
      this.info(`Shortening ${fields.length} internal properties`);
    },
    // A watch rebuild can change the shared name map even for unchanged modules.
    shouldTransformCachedModule({ id }) {
      if (application(id)) return true;
    },
    async transform(code, id) {
      if (!application(id)) return;
      const result = await transformWithEsbuild(code, id, {
        loader: 'js',
        target: 'esnext',
        sourcemap: false,
        mangleProps,
        mangleCache,
      });
      for (const [field, key] of Object.entries(mangleCache))
        if (result.mangleCache?.[field] !== key) this.error(`Inconsistent key for ${field} in ${id}`);
      return { code: result.code, map: null };
    },
  };
}

export function productionWgsl(dir: string): Plugin {
  let sources: Map<string, string>;
  let optimized: ReturnType<typeof optimizeWgsl>;
  const loaded = new Set<string>();
  return {
    name: 'stellune:wgsl',
    apply: 'build',
    enforce: 'pre',
    async buildStart() {
      const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.name.endsWith('.wgsl'))
        .map((entry) => canonical(resolve(entry.parentPath, entry.name)))
        .sort();
      sources = new Map(await Promise.all(files.map(async (file) => [file, await readFile(file, 'utf8')] as const)));
      optimized = optimizeWgsl(sources);
      files.forEach((file) => this.addWatchFile(file));
      loaded.clear();
    },
    load(id) {
      if (!id.endsWith('.wgsl?raw')) return null;
      const path = canonical(id.slice(0, -4));
      const shader = optimized.get(path);
      if (!shader) this.error(`Missing WGSL fragment ${path}`);
      loaded.add(path);
      return { code: `export default ${JSON.stringify(shader.code)}`, moduleSideEffects: false };
    },
    generateBundle() {
      if (!loaded.size) this.error('No WGSL fragments reached the production build');
      let before = 0,
        after = 0,
        removed = 0;
      for (const path of loaded) {
        const shader = optimized.get(path)!;
        before += Buffer.byteLength(sources.get(path)!);
        after += Buffer.byteLength(shader.code);
        removed += shader.removed;
      }
      this.info(
        `WGSL: ${before} → ${after} bytes across ${loaded.size} fragments, ${removed} unused declarations removed`,
      );
    },
  };
}

export function precompressAssets(): Plugin {
  return {
    name: 'stellune:precompress',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        for (const item of Object.values(bundle)) {
          if (!/\.(css|html|js)$/.test(item.fileName)) continue;
          const data = item.type === 'chunk' ? item.code : item.source;
          const bytes = typeof data === 'string' ? Buffer.from(data) : data;
          if (bytes.length < 1024) continue;
          for (const [extension, compress] of [
            ['br', brotliCompressSync],
            ['gz', gzipSync],
          ] as const) {
            const source = compress(bytes);
            if (source.length < bytes.length)
              this.emitFile({ type: 'asset', fileName: `${item.fileName}.${extension}`, source });
          }
        }
      },
    },
  };
}
