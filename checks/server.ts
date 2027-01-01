// The application of a checkout as its sources are, for the checks: Astro's development server, or Vite's for a checkout from before
// the site was Astro's. Each runs with its own dependencies. Files are not watched: a save must not reload a page that is measured.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export interface Source {
  /** Of the planetarium. */
  readonly url: string;
  close(): Promise<void>;
}

/** `cache`: a folder for what the server makes of the dependencies, where two run side by side. */
export async function serveSource(root: string, port: number, cache?: string): Promise<Source> {
  const path = resolve(root),
    own = <T,>(file: string) => import(pathToFileURL(`${path}/node_modules/${file}`).href) as Promise<T>,
    cacheDir = cache && `${path}/.tmp/${cache}`;
  if (existsSync(path + '/astro.config.ts')) {
    const { dev } = await own<typeof import('astro')>('astro/dist/index.js');
    const server = await dev({
      root: path,
      logLevel: 'error',
      server: { port, host: '127.0.0.1' },
      vite: { ...(cacheDir ? { cacheDir } : {}), server: { watch: null } },
    });
    return { url: `http://127.0.0.1:${server.address.port}/sky/`, close: () => server.stop() };
  }
  const { createServer } = await own<typeof import('vite')>('vite/dist/node/index.js');
  const server = await createServer({
    root: path,
    configFile: path + '/vite.config.ts',
    logLevel: 'error',
    ...(cacheDir ? { cacheDir } : {}),
    server: { port, strictPort: false, watch: null },
  });
  await server.listen();
  return { url: server.resolvedUrls!.local[0]! + 'sky/', close: () => server.close() };
}
