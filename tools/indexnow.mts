// Tells the search engines of IndexNow (indexnow.org: Bing, Yandex, Seznam, Naver) which pages have changed, so that they do not
// have to find out by themselves. What proves that the site is ours is a file with the key at its root (public/<key>.txt); the
// key is no secret.
//   node tools/indexnow.mts changed https://stellune.pages.dev > changed.txt    pages of dist/ that differ from the live ones
//   node tools/indexnow.mts send https://stellune.pages.dev < changed.txt       after they are published
import { readdirSync, readFileSync } from 'node:fs';

const [what, to = ''] = process.argv.slice(2);
const home = new URL(to).origin + '/';
const root = new URL('../', import.meta.url);

if (what === 'changed') {
  // The names of the scripts change with every release, the words do not.
  const words = (html: string) => html.replace(/\/assets\/[^"]+/g, '').replace(/\s+/g, ' ');
  const sitemap = readFileSync(new URL('dist/sitemap.xml', root), 'utf8');
  const pages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!).filter((url) => url.startsWith(home));
  await Promise.all(
    pages.map(async (url) => {
      const live = await fetch(url, { signal: AbortSignal.timeout(20_000) }).then(
        (r) => (r.ok ? r.text() : ''),
        () => '',
      );
      const built = readFileSync(new URL(`dist/${url.slice(home.length)}index.html`, root), 'utf8');
      if (words(live) !== words(built)) console.log(url);
    }),
  );
} else if (what === 'send') {
  const urlList = readFileSync(0, 'utf8').split('\n').filter(Boolean),
    key = readdirSync(new URL('public/', root)).flatMap((file) => /^([0-9a-f]{32})\.txt$/.exec(file)?.[1] ?? [])[0]!;
  if (urlList.length) {
    const answer = await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ host: new URL(home).host, key, keyLocation: `${home}${key}.txt`, urlList }),
      signal: AbortSignal.timeout(20_000),
    });
    console.log(`IndexNow: ${urlList.length} pages, ${answer.status}`);
  } else console.log('IndexNow: nothing has changed');
} else throw new Error('changed or send');
