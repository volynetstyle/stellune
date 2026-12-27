// The built app as a site on this machine, for a browser that anything may have opened.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

/** Answers with the files of dist/. `own` is asked first, and says whether it has answered; `head` goes into every page
 *  before all of its scripts. */
export function distSite(
  own: (path: string, request: IncomingMessage, response: ServerResponse) => boolean = () => false,
  head = '',
): RequestListener {
  if (!existsSync(join(dist, 'sky/index.html'))) throw new Error('No dist/: run pnpm build');
  return (request, response) => {
    const path = decodeURIComponent(new URL(request.url!, 'http://localhost').pathname);
    if (own(path, request, response)) return;
    let file = normalize(join(dist, path));
    if (!file.startsWith(dist + sep)) return void response.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) return void response.writeHead(404).end();
    response.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
    if (head && file.endsWith('.html'))
      return void response.end(readFileSync(file, 'utf8').replace('<head>', () => '<head>' + head));
    createReadStream(file).pipe(response);
  };
}
