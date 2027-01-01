// The built site on this machine, as a host gives it: for the checks, and for a browser that anything may have opened.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const built = fileURLToPath(new URL('../dist', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
};

interface Site {
  /** Asked first, and says whether it has answered. */
  own?: (path: string, request: IncomingMessage, response: ServerResponse) => boolean;
  /** Goes into every page before all of its scripts. */
  head?: string;
  dist?: string;
  /** The path that the site is served under, as in the build. */
  base?: string;
}

/** Answers with the files of a build. An address of a page without its last slash leads to the one with it, and keeps its scene. */
export function distSite({ own = () => false, head = '', dist = built, base = '/' }: Site = {}): RequestListener {
  const folder = normalize(join(dist, '.'));
  if (!existsSync(join(folder, 'sky/index.html'))) throw new Error('No dist/: run pnpm build');
  return (request, response) => {
    const { pathname, search } = new URL(request.url!, 'http://localhost'),
      path = decodeURIComponent(pathname);
    if (own(path, request, response)) return;
    let file = path.startsWith(base) ? normalize(join(folder, path.slice(base.length))) : '';
    if (file && file !== folder && !file.startsWith(folder + sep)) return void response.writeHead(403).end();
    if (file && existsSync(file) && statSync(file).isDirectory()) {
      file = join(file, 'index.html');
      if (!path.endsWith('/') && existsSync(file))
        return void response.writeHead(308, { Location: pathname + '/' + search }).end();
    }
    if (!file || !existsSync(file)) {
      response.writeHead(404, { 'Content-Type': TYPES['.html']! });
      return void response.end(readFileSync(join(folder, '404.html')));
    }
    response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    if (head && file.endsWith('.html'))
      return void response.end(readFileSync(file, 'utf8').replace('<head>', () => '<head>' + head));
    createReadStream(file).pipe(response);
  };
}

/** The same, listening. */
export async function serveDist(port: number, site: Site = {}) {
  const server = createServer(distSite(site));
  await new Promise<void>((ready, failed) => server.once('error', failed).listen(port, '127.0.0.1', ready));
  return {
    url: `http://127.0.0.1:${port}${site.base ?? '/'}`,
    async close() {
      // Open connections would keep the old server answering.
      server.closeAllConnections();
      await new Promise((closed) => server.close(closed));
    },
  };
}
