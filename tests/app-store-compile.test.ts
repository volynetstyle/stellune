import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileStore } from '@volynets/reflex-store/store';

test('domain store factories compile with the installed reflex-store transform', () => {
  for (const name of [
    'time',
    'observer',
    'camera',
    'optics',
    'layers',
    'selection',
    'panels',
    'preferences',
    'sceneState',
  ]) {
    const file = new URL(`../src/app/store/${name}.ts`, import.meta.url);
    const compiled = compileStore(readFileSync(file, 'utf8'), file.pathname);
    assert.deepEqual(compiled.diagnostics, [], name);
    assert.doesNotMatch(
      compiled.code,
      /\bcreateStore\s*\(/,
      `${name}: runtime stub survived compilation`,
    );
  }
});
