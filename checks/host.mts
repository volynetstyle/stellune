// A host against the files that it was given: every byte as it was built (the service worker installs nothing that differs from
// its hash, so a host that rewrites pages breaks the installed app), what may be kept and for how long, and what is not there.
//   pnpm build && pnpm check:host https://stellune.pages.dev/
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { root } from './browser.mts';

const [to = ''] = process.argv.slice(2);
const home = new URL(to).href;
const dist = root + 'dist/';

const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(dist, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
  .filter((file) => !/\.(br|gz)$|^_(headers|redirects|routes\.json)$|^404\.html$/.test(file))
  .sort();
// Of the thousands of star tiles every hundredth.
const tile = /^data\/sky\/(sources|gaia|hyg|archive)\//;
let tiles = 0;
const asked = files.filter((file) => !tile.test(file) || tiles++ % 100 === 0);

const faults: string[] = [];
const get = async (path: string) => {
  for (let tried = 1; ; tried++)
    try {
      return await fetch(home + path, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    } catch (error) {
      if (tried === 3) throw error;
    }
};
async function check(file: string) {
  const path = file.replace(/(^|\/)index\.html$/, '$1');
  const response = await get(path);
  const bytes = Buffer.from(await response.arrayBuffer());
  const kept = response.headers.get('cache-control') ?? '';
  if (response.status !== 200) faults.push(`${path}: ${response.status}`);
  else if (!bytes.equals(readFileSync(dist + file))) faults.push(`${path}: not the file that was built`);
  else if (path.startsWith('assets/') !== /max-age=31536000.*immutable/.test(kept)) faults.push(`${path}: ${kept}`);
  else if (!path.startsWith('assets/') && !/max-age=0/.test(kept)) faults.push(`${path}: ${kept}`);
  // The server of wrangler sends everything as it is.
  else if (home.startsWith('https:') && /\.(js|css)$/.test(path) && bytes.length > 1024)
    if (!response.headers.get('content-encoding')) faults.push(`${path}: not compressed`);
}
const queue = [...asked];
await Promise.all(
  Array.from({ length: 16 }, async () => {
    for (let file = queue.shift(); file !== undefined; file = queue.shift()) await check(file);
  }),
);
assert.deepEqual(faults, []);

// A page that is one release behind asks for a script that is gone. It must hear so, and not for good.
for (const path of ['assets/none-00000000.js', 'data/sky/none.bin', 'none/']) {
  const response = await get(path);
  assert.equal(response.status, 404, path);
  assert.doesNotMatch(response.headers.get('cache-control') ?? '', /immutable|max-age=[1-9]/, path);
}
// A link without its last slash keeps its scene.
const short = await get('sky?s=scene');
assert.ok([301, 302, 307, 308].includes(short.status), `sky: ${short.status}`);
assert.equal(new URL(short.headers.get('location')!, home + 'sky').href, home + 'sky/?s=scene');
// The one address with code behind it takes nothing but a measured visit (functions/t.ts).
const visit = (body: string, method = 'POST') =>
  fetch(home + 't', { method, body: method === 'POST' ? body : undefined, headers: { Origin: new URL(home).origin } });
assert.equal((await visit('', 'GET')).status, 405);
assert.equal((await visit('{}')).status, 400);
console.log(`${home} gives ${asked.length} files of ${files.length} as they were built`);
