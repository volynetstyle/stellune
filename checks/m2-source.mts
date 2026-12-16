import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformWithEsbuild } from 'vite';
import { root } from './browser.mts';

const read = (p: string) => readFileSync(root+p,'utf8').replaceAll('\r\n','\n');
const path = 'src/render/shaders/points.wgsl';
const source = read(path);
// Apply only the two archived source diffs in memory. Fail on any context mismatch.
function trial(file: string) {
  const patch = read('checks/m2-candidate.patch').split('diff --git a/'+file+' b/'+file+'\n')[1]!;
  const lines = read(file).split('\n');
  for (const match of [...patch.split('diff --git ')[0]!.split('--- a/checks/scale-consistency.mts')[0]!.matchAll(/^@@ -(\d+),(\d+) \+\d+,(\d+) @@.*\n((?:[ +\-].*\n)+)/gm)].reverse()) {
    const [,start,count,n,body] = match;
    const chunk = body!.slice(0,-1).split('\n');
    const old = chunk.filter(l=>l[0]!=='+').map(l=>l.slice(1)).slice(0,+count!);
    const next = chunk.filter(l=>l[0]!=='-').map(l=>l.slice(1)).slice(0,+n!);
    assert.deepEqual(lines.splice(+start!-1,+count!,...next),old);
  }
  return lines.join('\n');
}
const candidate = trial(path);
const ts = (await transformWithEsbuild(trial('src/render/points.ts'),'points.ts',{ target:'esnext', define:{'import.meta.env.DEV':'true'} })).code;
assert.ok(candidate.includes('192.0 / r') && candidate.includes('screenSun(toSun, trueDir)') && ts.includes('b.phase'));
export { source, candidate, ts };
