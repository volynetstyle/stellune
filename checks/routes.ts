import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The pages of a build by its map of the site, without the last slash: `` is the front page. */
export function routesOf(dist: string) {
  const map = readFileSync(join(dist, 'sitemap.xml'), 'utf8'),
    routes = [...map.matchAll(/<loc>https:\/\/[^/<]+\/([^<]*)<\/loc>/g)].map((m) => m[1]!.replace(/\/$/, ''));
  if (!routes.includes('') || !routes.includes('sky')) throw new Error(`No pages in the sitemap of ${dist}`);
  return routes;
}
