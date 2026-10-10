import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { projectPath, sha256 } from '../tools/lib/project.ts';
import { fetchChecked } from '../tools/lib/http.ts';
import { composeDocument, APP_MARKER, STATE_MARKER } from '../src/server/template.ts';

test('tools resolve the same project root when launched from another directory', () => {
  const url = pathToFileURL(projectPath('tools/lib/project.ts')).href;
  const actual = execFileSync(
    process.execPath,
    [
      '--experimental-strip-types',
      '--input-type=module',
      '-e',
      `import { projectPath } from ${JSON.stringify(url)}; process.stdout.write(projectPath('src/data/stars.json'));`,
    ],
    { cwd: tmpdir(), encoding: 'utf8' },
  );
  assert.equal(actual, projectPath('src/data/stars.json'));
  assert.equal(
    sha256(Buffer.from('abc')),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

test('checked downloads propagate HTTP errors and caller timeout options', async (t) => {
  let request: RequestInit | undefined;
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options: RequestInit) => {
    request = options;
    return new Response('missing', { status: 404 });
  });
  await assert.rejects(
    fetchChecked('https://example.invalid/data', { label: 'Catalogue', timeoutMs: 1000 }),
    /Catalogue: 404/,
  );
  assert.ok(request?.signal instanceof AbortSignal);
});

test('shared document composition preserves literal HTML and safely serializes hydration state', () => {
  const html = composeDocument(
    `<html lang="en"><title>placeholder</title>${APP_MARKER}<script>${STATE_MARKER}</script></html>`,
    {
      appHtml: '<main>$& and $1</main>',
      state: { initialLocale: 'uk', initialDate: '</script><script>' },
    },
  );
  assert.ok(html.includes('<html lang="uk" dir="ltr">'));
  assert.ok(html.includes('<main>$& and $1</main>'));
  assert.ok(html.includes('\\u003c/script>\\u003cscript>'));
  assert.ok(!html.includes(APP_MARKER));
  assert.ok(!html.includes(STATE_MARKER));
});
