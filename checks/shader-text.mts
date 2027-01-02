// Gives Node the text of a shader as Vite does (`?raw`), for what runs the app's modules without a page:
//   node --import=./checks/shader-text.mts …
// perf.mts lets it into an earlier commit as well, which has none of its own.
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

registerHooks({
  load: (url, context, next) =>
    url.endsWith('.wgsl?raw')
      ? {
          format: 'module',
          shortCircuit: true,
          source: `export default ${JSON.stringify(readFileSync(new URL(url), 'utf8'))}`,
        }
      : next(url, context),
});
