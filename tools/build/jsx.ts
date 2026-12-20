// Compiles .tsx with dom-expressions: each element becomes a cloned template, each dynamic expression one Quant effect on
// the node it changes (src/jsx). There is no virtual DOM and nothing to diff.
import { fileURLToPath } from 'node:url';
import { transformAsync, type TransformOptions } from '@babel/core';
import { transformWithEsbuild, type Plugin } from 'vite';

const src = (path: string) => fileURLToPath(new URL('../../src/' + path, import.meta.url));

export function quantJsx(): Plugin {
  let development = false;
  return {
    name: 'stellune:jsx',
    enforce: 'pre',
    config: () => ({
      resolve: {
        alias: [
          { find: /^rxcore$/, replacement: src('jsx/rxcore.ts') },
          { find: /^quant-dom$/, replacement: src('jsx/index.ts') },
        ],
      },
      // Bundled ahead of time, the runtime would get a reactive core of its own.
      optimizeDeps: { exclude: ['dom-expressions'] },
    }),
    configResolved(config) {
      development = config.command === 'serve';
    },
    async transform(code, id) {
      const path = id.split('?')[0]!;
      // The runtime ships its development messages behind a marker for the library that embeds it to replace.
      if (path.endsWith('/dom-expressions/src/client.js'))
        return { code: code.replaceAll('"_DX_DEV_"', String(development)), map: null };
      if (!path.endsWith('.tsx')) return;
      const script = await transformWithEsbuild(code, path, { loader: 'tsx', jsx: 'preserve', target: 'esnext' });
      const result = await transformAsync(script.code, {
        filename: path,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        inputSourceMap: script.map as TransformOptions['inputSourceMap'],
        // Listeners sit on their own elements: with a few dozen of them delegation saves nothing.
        plugins: [['babel-plugin-jsx-dom-expressions', { moduleName: 'quant-dom', delegateEvents: false }]],
      });
      return { code: result!.code!, map: result!.map };
    },
  };
}
