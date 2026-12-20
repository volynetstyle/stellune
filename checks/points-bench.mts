// Compare revisions of points.wgsl in the same app, in both orders. Requires compatible shader bindings.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { launchChrome, root, startServer } from './browser.mts';

const path = 'src/render/shaders/points.wgsl';
const revisions = process.argv.slice(2);
assert.ok(revisions.length, 'Pass at least one git revision to compare with the working tree');
const versions = revisions.map((revision) => {
  const hash = execFileSync('git', ['rev-parse', '--verify', '--end-of-options', revision + '^{commit}'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  return { revision, code: execFileSync('git', ['show', hash + ':' + path], { cwd: root, encoding: 'utf8' }) };
});
const working = readFileSync(root + path, 'utf8');
/** The records and bindings the app writes: everything before the first constant, without comments or layout. */
const layout = (code: string) =>
  code
    .slice(0, code.indexOf('\nconst '))
    .replace(/\/\*[^]*?\*\/|\/\/.*/g, '')
    .replace(/\s+/g, '');
for (const { revision, code } of versions)
  assert.equal(
    layout(code),
    layout(working),
    revision + ' has other records or bindings. Compare complete builds: checks/ab.mts',
  );
versions.push({ revision: 'working', code: working });
const scenes = {
  'night-wide': 't=2026-08-12T21:30:00Z&az=180&el=50&fov=120',
  Venus: 't=2026-11-20T04:30:00Z&lat=0&look=venus&fov=0.2&eye=0&terrain=0',
};
const results = [];
const { server, url } = await startServer(5197);
const browser = await launchChrome();
try {
  for (const [scene, params] of Object.entries(scenes)) {
    for (const { revision, code } of [...versions, ...versions.slice().reverse()]) {
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
      let loaded = false;
      await page.route('**/shaders/points.wgsl?*', (route) => {
        loaded = true;
        return route.fulfill({ contentType: 'application/javascript', body: 'export default ' + JSON.stringify(code) });
      });
      await page.goto(url + '?' + params + '&rate=0&labels=0&bench=5');
      await page.waitForFunction(() => document.body.dataset.bench || document.body.dataset.error, null, {
        timeout: 180_000,
      });
      const { bench, error } = await page.evaluate(() => ({ ...document.body.dataset }));
      assert.ok(loaded && bench && !error, error ?? 'Missing shader or benchmark');
      const { adapter, passes, timestamps } = JSON.parse(bench);
      assert.ok(timestamps && passes.points?.count > 0, 'GPU timestamp queries required');
      results.push({
        scene,
        revision,
        adapter,
        ...passes.points,
        cull: passes['cull stars'].median,
        display: passes.display.median,
      });
      console.log(results.at(-1));
      await page.close();
    }
  }
  mkdirSync(root + 'checks/out', { recursive: true });
  writeFileSync(root + 'checks/out/points-bench.json', JSON.stringify(results, null, 2));
} finally {
  await browser.close();
  await server.close();
}
